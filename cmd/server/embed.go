package main

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"

	webfiles "github.com/adrfranklin/pawn-playground/web"
	wasmfiles "github.com/adrfranklin/pawn-playground/web/wasm"
)

const embedAncestors = "https://open.mp https://packages.open.mp https://forum.open.mp"

type executionAsset struct {
	path string
	fsys fs.FS
	file string
}

var executionAssets = []executionAsset{
	{path: "js/pawn-compiler-worker.js", fsys: webfiles.FS, file: "js/pawn-compiler-worker.js"},
	{path: "js/pawn-runner-worker.js", fsys: webfiles.FS, file: "js/pawn-runner-worker.js"},
	{path: "js/pawn-worker-output.js", fsys: webfiles.FS, file: "js/pawn-worker-output.js"},
	{path: "wasm/pawncc.js", fsys: wasmfiles.FS, file: "pawncc.js"},
	{path: "wasm/pawncc.wasm", fsys: wasmfiles.FS, file: "pawncc.wasm"},
	{path: "wasm/pawncc.data", fsys: wasmfiles.FS, file: "pawncc.data"},
	{path: "wasm/pawnrun.js", fsys: wasmfiles.FS, file: "pawnrun.js"},
	{path: "wasm/pawnrun.wasm", fsys: wasmfiles.FS, file: "pawnrun.wasm"},
}

const executionAssetCSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"

func registerEmbed(mux *http.ServeMux, developmentOrigin string) error {
	ancestors, err := embedFrameAncestors(developmentOrigin)
	if err != nil {
		return err
	}
	page, err := webfiles.FS.ReadFile("embed.html")
	if err != nil {
		return fmt.Errorf("read embed document: %w", err)
	}
	prefix, err := executionAssetPrefix()
	if err != nil {
		return err
	}

	page = bytes.ReplaceAll(page, []byte("__EMBED_WORKER_BASE__"), []byte(prefix+"js/"))
	page = bytes.ReplaceAll(page, []byte("__EMBED_PARENTS__"), []byte(ancestors))
	for _, asset := range executionAssets {
		mux.Handle(prefix+asset.path, noCacheHandler(http.HandlerFunc(asset.serve)))
	}
	mux.HandleFunc("/embed.html", http.NotFound)
	mux.HandleFunc("/embed", serveEmbed(page, ancestors))
	return nil
}

func embedFrameAncestors(developmentOrigin string) (string, error) {
	if developmentOrigin == "" {
		return embedAncestors, nil
	}
	origin, err := url.Parse(developmentOrigin)
	if err != nil || origin.Scheme != "http" || origin.User != nil ||
		origin.Port() == "" || origin.Scheme+"://"+origin.Host != developmentOrigin ||
		!net.ParseIP(origin.Hostname()).IsLoopback() {
		return "", fmt.Errorf("embed development origin must be an HTTP loopback origin with a port")
	}
	return embedAncestors + " " + developmentOrigin, nil
}

func executionAssetPrefix() (string, error) {
	hash := sha256.New()
	for _, asset := range executionAssets {
		content, err := fs.ReadFile(asset.fsys, asset.file)
		if err != nil {
			return "", fmt.Errorf("read execution asset %s: %w", asset.path, err)
		}
		// hash.Hash.Write never returns an error.
		_, _ = hash.Write(content)
	}
	revision := hex.EncodeToString(hash.Sum(nil)[:12])
	return "/embed-assets/" + revision + "/", nil
}

func (asset executionAsset) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Security-Policy", executionAssetCSP)
	http.ServeFileFS(w, r, asset.fsys, asset.file)
}

func serveEmbed(page []byte, ancestors string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/embed" {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		var token [18]byte
		if _, err := rand.Read(token[:]); err != nil {
			http.Error(w, "could not prepare embed", http.StatusInternalServerError)
			return
		}
		nonce := base64.StdEncoding.EncodeToString(token[:])
		policy := strings.Join([]string{
			"default-src 'none'",
			"script-src 'self'",
			"style-src 'self' 'nonce-" + nonce + "'",
			"font-src 'self'",
			"img-src 'self'",
			"worker-src 'self'",
			"base-uri 'none'",
			"form-action 'none'",
			"frame-ancestors " + ancestors,
		}, "; ")

		headers := w.Header()
		headers.Set("Content-Type", "text/html; charset=utf-8")
		headers.Set("Cache-Control", "no-store")
		headers.Set("Content-Security-Policy", policy)
		headers.Del("X-Frame-Options")
		if r.Method == http.MethodGet {
			document := bytes.ReplaceAll(page, []byte("__EMBED_STYLE_NONCE__"), []byte(nonce))
			if _, err := w.Write(document); err != nil {
				log.Printf("write embed document: %v", err)
			}
		}
	}
}
