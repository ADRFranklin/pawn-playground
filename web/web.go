package web

import "embed"

//go:embed *.html *.svg *.json *.js js/*.js js/*.d.ts css/*.css vendor icons
var FS embed.FS
