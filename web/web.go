package web

import "embed"

//go:embed *.html *.svg *.json *.js js/*.js js/*.d.ts css/*.css fonts vendor icons
var FS embed.FS
