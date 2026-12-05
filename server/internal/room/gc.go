package room

import (
	"context"
	"time"

	"origodrop/server/internal/logger"
)

func (m *Manager) GC(now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()

	for k, exp := range m.blacklist {
		if !now.Before(exp) {
			delete(m.blacklist, k)
		}
	}

	expiredGrace := make(map[string]bool)
	for _, rid := range m.reconnect.Expire(now) {
		expiredGrace[rid] = true
	}

	for _, r := range m.rooms {
		r.Mu.Lock()
		timedOut := false
		for slot, p := range r.Peers {
			if now.Sub(p.LastPong) > m.cfg.HeartbeatTimeout {
				_ = p.Conn.Close(4008, "heartbeat_timeout")
				delete(r.Peers, slot)
				timedOut = true
			}
		}

		graceExpired := expiredGrace[r.ID] && len(r.Peers) < 2
		hasGrace := m.reconnect.HasActive(r.ID, now)

		shouldDestroy := false
		if (timedOut || graceExpired) && r.WasReady {
			shouldDestroy = true
		} else if now.Sub(r.CreatedAt) > m.cfg.MaxTTL {
			shouldDestroy = true
		} else if !r.WasReady && len(r.Peers) < 2 && now.Sub(r.CreatedAt) > m.cfg.WaitPeerTimeout {
			shouldDestroy = true
		} else if len(r.Peers) == 0 && !hasGrace {
			shouldDestroy = true
		}

		if shouldDestroy {
			closeCode := 4008
			closeReason := "room_expired"
			if (timedOut || graceExpired) && r.WasReady {
				closeCode = 4025
				closeReason = "ERR_CONN_INTERRUPTED"
			}
			for _, p := range r.Peers {
				_ = p.Conn.Close(closeCode, closeReason)
			}
			m.destroyLocked(r, now)
		}
		r.Mu.Unlock()
	}
}

func (m *Manager) StartGC(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				m.GC(now)
			}
		}
	}()
}

func (m *Manager) ActiveRoomCount() int {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return len(m.rooms)
}

func (m *Manager) HasRoom(roomID string) bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	_, ok := m.rooms[roomID]
	return ok
}

func (m *Manager) IsBlacklisted(roomID string) bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	exp, ok := m.blacklist[roomID]
	return ok && time.Now().Before(exp)
}

func (m *Manager) destroyLocked(r *Room, now time.Time) {
	m.reconnect.ClearRoom(r.ID)
	delete(m.rooms, r.ID)
	if count := m.ipRooms[r.CreatorPrefix]; count <= 1 {
		delete(m.ipRooms, r.CreatorPrefix)
	} else {
		m.ipRooms[r.CreatorPrefix] = count - 1
	}
	if r.WasReady {
		ttlRemaining := r.CreatedAt.Add(m.cfg.BlacklistTTL).Sub(now)
		if ttlRemaining > 0 {
			m.blacklist[r.ID] = now.Add(ttlRemaining)
		}
	}
	m.log.Info("room destroyed", "room", logger.MaskRoomID(r.ID), "wasReady", r.WasReady)
}
