package main

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"

	"github.com/adrfranklin/pawn-playground/internal/store"
	webfiles "github.com/adrfranklin/pawn-playground/web"
	wasmfiles "github.com/adrfranklin/pawn-playground/web/wasm"
)

var (
	flagAddr = flag.String("addr", envOr("PLAYGROUND_ADDR", ":7070"), "listen address (env: PLAYGROUND_ADDR)")
	flagDB   = flag.String("db", envOr("PLAYGROUND_DB", "playground.db"), "path to SQLite database file (env: PLAYGROUND_DB)")
)

func main() {
	flag.Parse()
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	db, err := store.Open(*flagDB)
	if err != nil {
		return fmt.Errorf("open store: %w", err)
	}
	defer func() {
		if err := db.Close(); err != nil {
			log.Printf("close store: %v", err)
		}
	}()
	log.Printf("snippet store: %s", *flagDB)

	handler, err := routes(db, os.Getenv("PLAYGROUND_EMBED_DEV_ORIGIN"))
	if err != nil {
		return err
	}
	log.Printf("listening on %s", *flagAddr)
	if err := http.ListenAndServe(*flagAddr, handler); err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	return nil
}

func routes(db *store.Store, developmentOrigin string) (http.Handler, error) {
	mux := http.NewServeMux()
	if err := registerEmbed(mux, developmentOrigin); err != nil {
		return nil, fmt.Errorf("configure embed: %w", err)
	}
	registerSDK(mux)

	// Share API.
	mux.HandleFunc("/api/share", func(w http.ResponseWriter, r *http.Request) {
		handleShare(w, r, db)
	})
	mux.HandleFunc("/api/share/", func(w http.ResponseWriter, r *http.Request) {
		handleGetShare(w, r, db)
	})
	mux.HandleFunc("/s/", serveIndex)
	mux.HandleFunc("GET /open", serveImportPage)
	mux.HandleFunc("GET /js/ppg-import-editor.bundle.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		http.ServeFileFS(w, r, webfiles.FS, "js/ppg-editor.bundle.js")
	})
	mux.Handle("/wasm/", http.StripPrefix("/wasm/", noCacheHandler(http.FileServer(http.FS(wasmfiles.FS)))))
	static := gzipHandler(http.FileServer(http.FS(webfiles.FS)))
	mux.Handle("/sw.js", noCacheHandler(static))
	mux.Handle("/js/ppg-workspace.js", noCacheHandler(static))
	mux.Handle("/", static)

	return securityHeaders(mux), nil
}

func serveImportPage(w http.ResponseWriter, r *http.Request) {
	index, err := webfiles.FS.ReadFile("index.html")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	// The import landing page bypasses precache entries from older releases.
	page := bytes.ReplaceAll(index, []byte("/js/ppg-editor.bundle.js"), []byte("/js/ppg-import-editor.bundle.js"))
	w.Header().Set("Cache-Control", "no-store")
	writeHTML(w, page)
}

type shareRequest struct {
	Code string `json:"code"`
}

type shareResponse struct {
	ID  string `json:"id"`
	URL string `json:"url"`
}

const maxSnippetBytes = 64 * 1024 // 64 KB

// Accept legacy share IDs as well as the eight-character IDs issued today.
var validID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

func handleShare(w http.ResponseWriter, r *http.Request, db *store.Store) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxSnippetBytes+1))
	if err != nil {
		http.Error(w, "read error", http.StatusBadRequest)
		return
	}
	if len(body) > maxSnippetBytes {
		http.Error(w, "snippet too large (max 64 KB)", http.StatusRequestEntityTooLarge)
		return
	}
	var req shareRequest
	if err := json.Unmarshal(body, &req); err != nil {
		http.Error(w, "invalid JSON", http.StatusBadRequest)
		return
	}
	if req.Code == "" {
		http.Error(w, "code is required", http.StatusBadRequest)
		return
	}
	id, err := db.SaveSnippet(r.Context(), req.Code)
	if err != nil {
		log.Printf("save snippet: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(shareResponse{ID: id, URL: "/s/" + id}); err != nil {
		log.Printf("encode share response: %v", err)
	}
}

func handleGetShare(w http.ResponseWriter, r *http.Request, db *store.Store) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/share/")
	if id == "" {
		http.Error(w, "missing id", http.StatusBadRequest)
		return
	}
	if !validID.MatchString(id) {
		http.Error(w, "invalid id", http.StatusBadRequest)
		return
	}
	code, ok, err := db.GetSnippet(r.Context(), id)
	if err != nil {
		log.Printf("get snippet: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if !ok {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(map[string]string{"code": code}); err != nil {
		log.Printf("encode get-share response: %v", err)
	}
}

func serveIndex(w http.ResponseWriter, _ *http.Request) {
	data, err := webfiles.FS.ReadFile("index.html")
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	writeHTML(w, data)
}

func writeHTML(w http.ResponseWriter, page []byte) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if _, err := w.Write(page); err != nil {
		log.Printf("write HTML response: %v", err)
	}
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func noCacheHandler(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		w.Header().Set("Pragma", "no-cache")
		w.Header().Set("Expires", "0")
		h.ServeHTTP(w, r)
	})
}

func securityHeaders(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.ServeHTTP(w, r)
	})
}

func gzipHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Add("Vary", "Accept-Encoding")
		if r.Header.Get("Range") != "" || !acceptsGzip(strings.Join(r.Header.Values("Accept-Encoding"), ",")) {
			next.ServeHTTP(w, r)
			return
		}

		writer, err := gzip.NewWriterLevel(w, gzip.BestSpeed)
		if err != nil {
			next.ServeHTTP(w, r)
			return
		}
		defer func() {
			if err := writer.Close(); err != nil && !errors.Is(err, http.ErrBodyNotAllowed) {
				log.Printf("finish gzip response: %v", err)
			}
		}()
		w.Header().Set("Content-Encoding", "gzip")
		next.ServeHTTP(&gzipResponseWriter{ResponseWriter: w, gz: writer}, r)
	})
}

func acceptsGzip(acceptEncoding string) bool {
	for _, entry := range strings.Split(acceptEncoding, ",") {
		coding, parameter, weighted := strings.Cut(strings.TrimSpace(entry), ";")
		if !strings.EqualFold(strings.TrimSpace(coding), "gzip") {
			continue
		}
		if !weighted {
			return true
		}
		key, weight, ok := strings.Cut(strings.TrimSpace(parameter), "=")
		if !ok || strings.TrimSpace(key) != "q" {
			continue
		}
		quality, err := strconv.ParseFloat(strings.TrimSpace(weight), 64)
		if err == nil && quality > 0 && quality <= 1 {
			return true
		}
	}
	return false
}

type gzipResponseWriter struct {
	http.ResponseWriter
	gz *gzip.Writer
}

func (g *gzipResponseWriter) Write(b []byte) (int, error) {
	g.ResponseWriter.Header().Del("Content-Length")
	return g.gz.Write(b)
}

func (g *gzipResponseWriter) WriteHeader(code int) {
	g.ResponseWriter.Header().Del("Content-Length")
	g.ResponseWriter.WriteHeader(code)
}
