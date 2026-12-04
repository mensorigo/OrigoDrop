package ws

import (
	"sync"
	"time"
)

type RelayBudget struct {
	mu           sync.Mutex
	dayKey       string
	globalBytes  int64
	ipBytes      map[string]int64
	ipLimit      int64
	globalLimit  int64
}

func NewRelayBudget(ipDailyBytes, globalDailyBytes int64) *RelayBudget {
	return &RelayBudget{
		dayKey:      currentDayKey(time.Now()),
		ipBytes:     make(map[string]int64),
		ipLimit:     ipDailyBytes,
		globalLimit: globalDailyBytes,
	}
}

func (b *RelayBudget) AllowAndAdd(ipPrefix string, size int64) bool {
	nowDay := currentDayKey(time.Now())
	b.mu.Lock()
	defer b.mu.Unlock()

	if b.dayKey != nowDay {
		b.dayKey = nowDay
		b.globalBytes = 0
		b.ipBytes = make(map[string]int64)
	}

	if b.globalLimit > 0 && b.globalBytes+size > b.globalLimit {
		return false
	}
	if b.ipLimit > 0 && b.ipBytes[ipPrefix]+size > b.ipLimit {
		return false
	}

	b.globalBytes += size
	b.ipBytes[ipPrefix] += size
	return true
}

func currentDayKey(t time.Time) string {
	return t.UTC().Format("2006-01-02")
}
