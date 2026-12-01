package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSDKDistribution(t *testing.T) {
	handler, err := routes(nil, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/v1/embed.js", "/v1/embed.d.ts"} {
		response := httptest.NewRecorder()
		request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, path, nil)
		request.Header.Set("Origin", "https://unrelated.example")
		handler.ServeHTTP(response, request)
		headers := response.Header()
		if response.Code != http.StatusOK || headers.Get("Access-Control-Allow-Origin") != "*" ||
			headers.Get("X-Frame-Options") != "DENY" || !strings.Contains(headers.Get("Cache-Control"), "must-revalidate") {
			t.Errorf("incorrect public SDK response for %s: %d %v", path, response.Code, headers)
		}
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/share", nil))
	if response.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Error("SDK CORS must not apply to unrelated routes")
	}
}
