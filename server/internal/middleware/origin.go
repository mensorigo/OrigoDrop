package middleware

import (
	"net/http"
	"net/url"
	"strings"
)

func IsOriginAllowed(r *http.Request, allowedOrigins []string) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if len(allowedOrigins) > 0 {
		for _, allowed := range allowedOrigins {
			if strings.EqualFold(origin, allowed) {
				return true
			}
		}
		return false
	}
	return strings.EqualFold(u.Host, r.Host)
}
