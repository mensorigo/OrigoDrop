package middleware

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
)

type ClientIPExtractor struct {
	trustedProxies []netip.Prefix
}

func NewClientIPExtractor(trustedProxies []netip.Prefix) *ClientIPExtractor {
	return &ClientIPExtractor{trustedProxies: trustedProxies}
}

func (e *ClientIPExtractor) ExtractPrefix(r *http.Request) string {
	remoteAddr := parseAddr(r.RemoteAddr)
	if remoteAddr.IsValid() && e.isTrusted(remoteAddr) {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			parts := strings.Split(xff, ",")
			for i := len(parts) - 1; i >= 0; i-- {
				addr := parseAddr(strings.TrimSpace(parts[i]))
				if !addr.IsValid() {
					break
				}
				if !e.isTrusted(addr) {
					return NormalizePrefix(addr)
				}
			}
			return NormalizePrefix(remoteAddr)
		}
		if realIP := strings.TrimSpace(r.Header.Get("X-Real-IP")); realIP != "" {
			if addr := parseAddr(realIP); addr.IsValid() && !e.isTrusted(addr) {
				return NormalizePrefix(addr)
			}
		}
	}
	if remoteAddr.IsValid() {
		return NormalizePrefix(remoteAddr)
	}
	return "unknown"
}

func (e *ClientIPExtractor) isTrusted(addr netip.Addr) bool {
	unmapped := addr.Unmap()
	for _, p := range e.trustedProxies {
		if p.Contains(unmapped) {
			return true
		}
	}
	return false
}

func parseAddr(raw string) netip.Addr {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return netip.Addr{}
	}
	if host, _, err := net.SplitHostPort(trimmed); err == nil {
		trimmed = host
	}
	addr, err := netip.ParseAddr(trimmed)
	if err != nil {
		return netip.Addr{}
	}
	return addr.Unmap()
}

func NormalizePrefix(addr netip.Addr) string {
	unmapped := addr.Unmap()
	if unmapped.Is4() {
		return unmapped.String()
	}
	p := netip.PrefixFrom(unmapped, 64).Masked()
	return p.String()
}
