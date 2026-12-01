package main

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWorkspaceAssetsBypassHTTPReuse(t *testing.T) {
	handler, err := routes(nil, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/sw.js", "/js/ppg-workspace.js"} {
		t.Run(path, func(t *testing.T) {
			request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, path, nil)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", response.Code)
			}
			if got := response.Header().Get("Cache-Control"); got != "no-cache, no-store, must-revalidate" {
				t.Errorf("Cache-Control = %q, want no-cache, no-store, must-revalidate", got)
			}
		})
	}
}

func TestGzipNegotiation(t *testing.T) {
	const body = "Pawn Playground"
	handler := gzipHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if _, err := io.WriteString(w, body); err != nil {
			t.Error(err)
		}
	}))

	for _, test := range []struct {
		name           string
		acceptEncoding string
		byteRange      string
		wantGzip       bool
	}{
		{name: "gzip", acceptEncoding: "br, gzip", wantGzip: true},
		{name: "weighted gzip", acceptEncoding: "GZip; q=0.5", wantGzip: true},
		{name: "disabled gzip", acceptEncoding: "gzip;q=0"},
		{name: "different encoding", acceptEncoding: "xgzip"},
		{name: "identity", acceptEncoding: "identity"},
		{name: "range", acceptEncoding: "gzip", byteRange: "bytes=0-3"},
	} {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/", nil)
			request.Header.Set("Accept-Encoding", test.acceptEncoding)
			if test.byteRange != "" {
				request.Header.Set("Range", test.byteRange)
			}

			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)

			if got := response.Header().Get("Vary"); got != "Accept-Encoding" {
				t.Errorf("Vary = %q, want Accept-Encoding", got)
			}
			if got := response.Header().Get("Content-Encoding") == "gzip"; got != test.wantGzip {
				t.Fatalf("gzip = %v, want %v", got, test.wantGzip)
			}
			var reader io.Reader = response.Body
			if test.wantGzip {
				decoder, err := gzip.NewReader(reader)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := decoder.Close(); err != nil {
						t.Error(err)
					}
				})
				reader = decoder
			}
			content, err := io.ReadAll(reader)
			if err != nil || string(content) != body {
				t.Errorf("response body = %q, error = %v, want %q", content, err, body)
			}
		})
	}
}
