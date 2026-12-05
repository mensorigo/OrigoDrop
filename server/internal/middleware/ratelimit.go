package middleware

import (
	"context"
	"net/http"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"origodrop/server/internal/config"
	"origodrop/server/internal/errs"
)

type limiterEntry struct {
	limiter  *rate.Limiter
	lastSeen time.Time
}

type IPRateLimiter struct {
	mu      sync.Mutex
	entries map[string]*limiterEntry
	limit   rate.Limit
	burst   int
	ttl     time.Duration
}

func NewIPRateLimiter(cfg config.RateLimitConfig) *IPRateLimiter {
	perSec := cfg.RequestsPerMinute / 60.0
	if perSec <= 0 {
		perSec = 1
	}
	return &IPRateLimiter{
		entries: make(map[string]*limiterEntry),
		limit:   rate.Limit(perSec),
		burst:   cfg.Burst,
		ttl:     cfg.EntryTTL,
	}
}

func (l *IPRateLimiter) Allow(prefix string) bool {
	now := time.Now()
	l.mu.Lock()
	entry, ok := l.entries[prefix]
	if !ok {
		entry = &limiterEntry{
			limiter:  rate.NewLimiter(l.limit, l.burst),
			lastSeen: now,
		}
		l.entries[prefix] = entry
	} else {
		entry.lastSeen = now
	}
	allowed := entry.limiter.Allow()
	l.mu.Unlock()
	return allowed
}

func (l *IPRateLimiter) Cleanup(now time.Time) {
	l.mu.Lock()
	for k, v := range l.entries {
		if now.Sub(v.lastSeen) > l.ttl {
			delete(l.entries, k)
		}
	}
	l.mu.Unlock()
}

func (l *IPRateLimiter) StartGC(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				l.Cleanup(now)
			}
		}
	}()
}

func (l *IPRateLimiter) Middleware(extractor *ClientIPExtractor) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			prefix := extractor.ExtractPrefix(r)
			if !l.Allow(prefix) {
				errs.WriteHTTP(w, errs.RateLimited)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
