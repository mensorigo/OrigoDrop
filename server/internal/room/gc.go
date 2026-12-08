package room

import (
	"context"
	"sync"
	"time"

	"origodrop/server/internal/logger"
)

const (
	gcCloseWaitTimeout    = 250 * time.Millisecond
	gcMaxCloseConcurrency = 64
	minBlacklistCap       = 1000
)

type pendingClose struct {
	conn   PeerConn
	code   int
	reason string
}

func (m *Manager) GC(now time.Time) {
	var toClose []pendingClose

	m.mu.Lock()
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
				toClose = append(toClose, pendingClose{conn: p.Conn, code: 4008, reason: "heartbeat_timeout"})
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
				toClose = append(toClose, pendingClose{conn: p.Conn, code: closeCode, reason: closeReason})
			}
			m.destroyLocked(r, now)
		}
		r.Mu.Unlock()
	}
	m.mu.Unlock()

	if len(toClose) == 0 {
		return
	}
	var wg sync.WaitGroup
	sem := make(chan struct{}, gcMaxCloseConcurrency)
	wg.Add(len(toClose))
	for _, item := range toClose {
		item := item
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			_ = item.conn.Close(item.code, item.reason)
		}()
	}
	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	timer := time.NewTimer(gcCloseWaitTimeout)
	defer timer.Stop()
	select {
	case <-done:
	case <-timer.C:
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
	if m.onDestroyed != nil {
		m.onDestroyed(r.ID)
	}
	delete(m.rooms, r.ID)
	if count := m.ipRooms[r.CreatorPrefix]; count <= 1 {
		delete(m.ipRooms, r.CreatorPrefix)
	} else {
		m.ipRooms[r.CreatorPrefix] = count - 1
	}
	if r.WasReady && m.cfg.BlacklistTTL > 0 {
		m.addBlacklistLocked(r.ID, now)
	}
	m.log.Info("room destroyed", "room", logger.MaskRoomID(r.ID), "wasReady", r.WasReady)
}

func (m *Manager) addBlacklistLocked(roomID string, now time.Time) {
	capLimit := m.cfg.MaxRooms * 4
	if capLimit < minBlacklistCap {
		capLimit = minBlacklistCap
	}
	if len(m.blacklist) >= capLimit {
		for k, exp := range m.blacklist {
			if !now.Before(exp) {
				delete(m.blacklist, k)
			}
		}
	}
	if len(m.blacklist) >= capLimit {
		var oldestKey string
		var oldestExp time.Time
		for k, exp := range m.blacklist {
			if oldestKey == "" || exp.Before(oldestExp) {
				oldestKey = k
				oldestExp = exp
			}
		}
		if oldestKey != "" {
			delete(m.blacklist, oldestKey)
		}
	}
	m.blacklist[roomID] = now.Add(m.cfg.BlacklistTTL)
}
