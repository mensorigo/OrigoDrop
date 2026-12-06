package ws

import (
	"sync"

	"golang.org/x/time/rate"

	"origodrop/server/internal/config"
)

type roomQuotaEntry struct {
	bytes   int64
	limiter *rate.Limiter
}

type RoomRelayQuota struct {
	mu    sync.Mutex
	cfg   config.RelayConfig
	rooms map[string]*roomQuotaEntry
}

func NewRoomRelayQuota(cfg config.RelayConfig) *RoomRelayQuota {
	return &RoomRelayQuota{
		cfg:   cfg,
		rooms: make(map[string]*roomQuotaEntry),
	}
}

func (q *RoomRelayQuota) Consume(roomID string, size int64) (*rate.Limiter, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()

	entry, ok := q.rooms[roomID]
	if !ok {
		var limiter *rate.Limiter
		if q.cfg.RoomRateBytesSec > 0 {
			limiter = rate.NewLimiter(rate.Limit(q.cfg.RoomRateBytesSec), int(q.cfg.MaxFrameBytes)*2)
		}
		entry = &roomQuotaEntry{limiter: limiter}
		q.rooms[roomID] = entry
	}

	if q.cfg.RoomQuotaBytes > 0 && entry.bytes+size > q.cfg.RoomQuotaBytes {
		return entry.limiter, false
	}
	entry.bytes += size
	return entry.limiter, true
}

func (q *RoomRelayQuota) Delete(roomID string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	delete(q.rooms, roomID)
}
