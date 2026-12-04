package main

import (
	"embed"
	"io/fs"
	"net/http"
	"os"
	"strings"
)

//go:embed all:dist
var distFS embed.FS

func spaHandler(staticDir string) http.Handler {
	var sub fs.FS
	if staticDir != "" {
		sub = os.DirFS(staticDir)
	} else {
		embedded, err := fs.Sub(distFS, "dist")
		if err != nil {
			return http.NotFoundHandler()
		}
		sub = embedded
	}
	fileServer := http.FileServerFS(sub)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			clean := strings.TrimPrefix(r.URL.Path, "/")
			f, err := sub.Open(clean)
			if err == nil {
				_ = f.Close()
				if strings.HasPrefix(r.URL.Path, "/assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				} else if r.URL.Path == "/sw-stream.js" || strings.HasSuffix(r.URL.Path, ".html") {
					w.Header().Set("Cache-Control", "no-cache")
				}
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		w.Header().Set("Cache-Control", "no-cache")
		r2 := *r
		urlCopy := *r.URL
		urlCopy.Path = "/"
		r2.URL = &urlCopy
		fileServer.ServeHTTP(w, &r2)
	})
}
