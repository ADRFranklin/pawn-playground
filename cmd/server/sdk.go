package main

import (
	"net/http"

	webfiles "github.com/adrfranklin/pawn-playground/web"
)

func registerSDK(mux *http.ServeMux) {
	mux.Handle("GET /v1/embed.js", gzipHandler(sdkAsset("js/ppg-sdk.bundle.js", "text/javascript; charset=utf-8", true)))
	mux.Handle("GET /v1/embed.d.ts", gzipHandler(sdkAsset("js/ppg-sdk.d.ts", "text/plain; charset=utf-8", false)))
}

func sdkAsset(file, contentType string, module bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Cache-Control", "public, max-age=300, must-revalidate")
		w.Header().Set("Content-Type", contentType)
		if module {
			w.Header().Set("X-TypeScript-Types", "/v1/embed.d.ts")
			w.Header().Set("Access-Control-Expose-Headers", "X-TypeScript-Types")
		}
		http.ServeFileFS(w, r, webfiles.FS, file)
	})
}
