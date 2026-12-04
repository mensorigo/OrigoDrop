package middleware

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func TestIPv6PrefixAggregationAndTrustedProxy(t *testing.T) {
	trusted := []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}
	ext := NewClientIPExtractor(trusted)

	req1 := httptest.NewRequest(http.MethodGet, "/", nil)
	req1.RemoteAddr = "127.0.0.1:12345"
	req1.Header.Set("X-Forwarded-For", "2001:db8:abcd:0012:1111:2222:3333:4444")

	req2 := httptest.NewRequest(http.MethodGet, "/", nil)
	req2.RemoteAddr = "127.0.0.1:54321"
	req2.Header.Set("X-Forwarded-For", "2001:db8:abcd:0012:aaaa:bbbb:cccc:dddd")

	p1 := ext.ExtractPrefix(req1)
	p2 := ext.ExtractPrefix(req2)
	if p1 != "2001:db8:abcd:12::/64" || p1 != p2 {
		t.Fatalf("expected identical /64 prefix, got %q and %q", p1, p2)
	}

	untrustedReq := httptest.NewRequest(http.MethodGet, "/", nil)
	untrustedReq.RemoteAddr = "198.51.100.9:9999"
	untrustedReq.Header.Set("X-Forwarded-For", "1.2.3.4")
	if got := ext.ExtractPrefix(untrustedReq); got != "198.51.100.9" {
		t.Fatalf("expected untrusted XFF ignored, got %q", got)
	}
}
