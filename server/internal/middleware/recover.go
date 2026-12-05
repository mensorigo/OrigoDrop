package middleware

import (
	"log/slog"
	"net/http"

	"origodrop/server/internal/errs"
)

func Recover(log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if rec := recover(); rec != nil {
					log.Error("panic recovered", "path", r.URL.Path, "panic", rec)
					errs.WriteHTTP(w, errs.Internal)
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}
