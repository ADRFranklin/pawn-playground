package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEmbedFramingHeaders(t *testing.T) {
	mux := http.NewServeMux()
	if err := registerEmbed(mux, ""); err != nil {
		t.Fatal(err)
	}
	handler := securityHeaders(mux)
	for _, tc := range []struct {
		method string
		path   string
		status int
		frame  string
	}{
		{http.MethodGet, "/embed", http.StatusOK, ""},
		{http.MethodHead, "/embed", http.StatusOK, ""},
		{http.MethodPost, "/embed", http.StatusMethodNotAllowed, "DENY"},
		{http.MethodGet, "/embed/", http.StatusNotFound, "DENY"},
		{http.MethodGet, "/embed.html", http.StatusNotFound, "DENY"},
		{http.MethodGet, "/other/../embed", http.StatusTemporaryRedirect, "DENY"},
	} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequestWithContext(t.Context(), tc.method, tc.path, nil))
		if response.Code != tc.status || response.Header().Get("X-Frame-Options") != tc.frame {
			t.Errorf("%s %s returned %d with X-Frame-Options %q", tc.method, tc.path, response.Code, response.Header().Get("X-Frame-Options"))
		}
		if tc.frame == "" && !strings.HasSuffix(response.Header().Get("Content-Security-Policy"), "frame-ancestors "+embedAncestors) {
			t.Errorf("%s %s did not restrict framing to the pilot origins", tc.method, tc.path)
		}
	}
}

func TestEmbedDevelopmentOriginIsLimitedToLoopback(t *testing.T) {
	for _, origin := range []string{"https://example.org", "http://localhost:7074", "http://127.0.0.1:7074/path"} {
		if err := registerEmbed(http.NewServeMux(), origin); err == nil {
			t.Errorf("accepted invalid development origin %q", origin)
		}
	}
}
