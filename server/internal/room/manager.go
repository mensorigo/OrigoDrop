package room

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"log/slog"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"origodrop/server/internal/config"
	"origodrop/server/internal/errs"
	"origodrop/server/internal/logger"
	"origodrop/server/internal/reconnect"
)

type Manager struct {
	mu              sync.RWMutex
	rooms           map[string]*Room
	ipRooms         map[string]int
	blacklist       map[string]time.Time
	cfg             config.RoomConfig
	msgMaxFramesSec int
	reconnect       reconnect.Service
	onDestroyed     func(roomID string)
	log             *slog.Logger
}

func NewManager(cfg config.RoomConfig, msgMaxFramesSec int, log *slog.Logger) *Manager {
	return NewManagerWithReconnect(cfg, msgMaxFramesSec, log, reconnect.NewService(cfg.ReconnectEnabled, cfg.GracePeriod))
}

func NewManagerWithReconnect(cfg config.RoomConfig, msgMaxFramesSec int, log *slog.Logger, svc reconnect.Service) *Manager {
	if svc == nil {
		svc = reconnect.NewService(false, 0)
	}
	if msgMaxFramesSec <= 0 {
		msgMaxFramesSec = 60
	}
	return &Manager{
		rooms:           make(map[string]*Room),
		ipRooms:         make(map[string]int),
		blacklist:       make(map[string]time.Time),
		cfg:             cfg,
		msgMaxFramesSec: msgMaxFramesSec,
		reconnect:       svc,
		log:             log,
	}
}

func (m *Manager) SetOnRoomDestroyed(fn func(roomID string)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onDestroyed = fn
}

func (m *Manager) OtherPeer(roomID, selfSlot, selfPeerID string) *Peer {
	m.mu.RLock()
	r, ok := m.rooms[roomID]
	m.mu.RUnlock()
	if !ok {
		return nil
	}
	r.Mu.RLock()
	defer r.Mu.RUnlock()
	if !hasMatchingPeer(r, selfSlot, selfPeerID) {
		return nil
	}
	for slot, p := range r.Peers {
		if slot != selfSlot {
			return p
		}
	}
	return nil
}

func IsValidRoomID(id string) bool {
	if len(id) < 16 || len(id) > 64 {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		isHex := (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
		if !isHex {
			return false
		}
	}
	return true
}

func (m *Manager) Join(roomID, ipPrefix string, conn PeerConn) (*JoinResult, *errs.AppError) {
	return m.JoinWithResume(roomID, ipPrefix, conn, "", "")
}

func (m *Manager) JoinWithResume(roomID, ipPrefix string, conn PeerConn, reconnectSlot, reconnectToken string) (*JoinResult, *errs.AppError) {
	if !IsValidRoomID(roomID) {
		e := errs.InvalidRoomID
		return nil, &e
	}

	now := time.Now()
	m.mu.Lock()
	defer m.mu.Unlock()

	if exp, blocked := m.blacklist[roomID]; blocked {
		if now.Before(exp) {
			e := errs.RoomBlacklisted
			return nil, &e
		}
		delete(m.blacklist, roomID)
	}

	r, exists := m.rooms[roomID]
	if !exists {
		if len(m.rooms) >= m.cfg.MaxRooms {
			e := errs.MaxRooms
			return nil, &e
		}
		if m.ipRooms[ipPrefix] >= m.cfg.MaxRoomsPerIP {
			e := errs.MaxRoomsPerIP
			return nil, &e
		}
		r = &Room{
			ID:            roomID,
			CreatedAt:     now,
			CreatorPrefix: ipPrefix,
			Peers:         make(map[string]*Peer, 2),
			VerifyReady:   make(map[string]bool, 2),
		}
		m.rooms[roomID] = r
		m.ipRooms[ipPrefix]++
	}

	r.Mu.Lock()
	defer r.Mu.Unlock()

	restored := false
	slot := "host"
	var staleConn PeerConn
	if reconnectSlot != "" && reconnectToken != "" {
		if m.reconnect.Claim(roomID, reconnectSlot, reconnectToken, now) {
			slot = reconnectSlot
			restored = true
		} else if existing, ok := r.Peers[reconnectSlot]; ok &&
			existing.ResumeToken != "" &&
			subtle.ConstantTimeCompare([]byte(existing.ResumeToken), []byte(reconnectToken)) == 1 {
			slot = reconnectSlot
			restored = true
			staleConn = existing.Conn
		}
	}

	if !restored {
		reserved := m.reconnect.ActiveSlots(roomID, now)
		if len(r.Peers)+len(reserved) >= 2 || (len(r.Peers) == 0 && len(reserved) > 0) {
			e := errs.RoomFull
			return nil, &e
		}
		if _, hasHost := r.Peers["host"]; hasHost || reserved["host"] {
			slot = "guest"
		}
	}

	peerID, err := randomHex(8)
	if err != nil {
		e := errs.Internal
		return nil, &e
	}

	peer := &Peer{
		ID:          peerID,
		Slot:        slot,
		ResumeToken: m.reconnect.NewToken(),
		IPPrefix:    ipPrefix,
		Conn:        conn,
		LastPong:    now,
		JoinedAt:    now,
		MsgRate:     rate.NewLimiter(rate.Limit(m.msgMaxFramesSec), m.msgMaxFramesSec*2),
	}
	r.Peers[slot] = peer
	if staleConn != nil {
		go func(c PeerConn) {
			_ = c.Close(1001, "replaced")
		}(staleConn)
	}
	if !restored {
		r.VerifyReady = make(map[string]bool, 2)
	} else if r.VerifyReady != nil {
		delete(r.VerifyReady, slot)
	}
	if len(r.Peers) == 2 {
		r.WasReady = true
	}

	m.log.Info("peer joined", "room", logger.MaskRoomID(roomID), "slot", slot, "count", len(r.Peers), "restored", restored)

	return &JoinResult{
		RoomID:    r.ID,
		Peer:      peer,
		PeerCount: len(r.Peers),
		Restored:  restored,
	}, nil
}

func (m *Manager) withRoomWrite(roomID string, fn func(r *Room, now time.Time)) {
	now := time.Now()
	m.mu.Lock()
	defer m.mu.Unlock()

	r, ok := m.rooms[roomID]
	if !ok {
		return
	}
	r.Mu.Lock()
	defer r.Mu.Unlock()
	fn(r, now)
}

func (m *Manager) withRoomLock(roomID string, fn func(r *Room, now time.Time)) {
	now := time.Now()
	m.mu.RLock()
	r, ok := m.rooms[roomID]
	m.mu.RUnlock()
	if !ok {
		return
	}
	r.Mu.Lock()
	defer r.Mu.Unlock()
	fn(r, now)
}

func hasMatchingPeer(r *Room, slot, peerID string) bool {
	p, exists := r.Peers[slot]
	return exists && p.ID == peerID
}

func clearPeersAndDissolve(r *Room) {
	r.VerifyReady = make(map[string]bool, 2)
	for k := range r.Peers {
		delete(r.Peers, k)
	}
}

func (m *Manager) Leave(roomID, slot, peerID string, intentional bool) LeaveResult {
	var res LeaveResult
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
		if !hasMatchingPeer(r, slot, peerID) {
			return
		}
		leaving := r.Peers[slot]
		delete(r.Peers, slot)
		if r.VerifyReady != nil {
			delete(r.VerifyReady, slot)
		}

		for _, other := range r.Peers {
			res.Remaining = other
			break
		}

		if !intentional && m.reconnect.Enabled() && leaving.ResumeToken != "" {
			if _, ok := m.reconnect.Reserve(roomID, slot, leaving.ResumeToken, now); ok {
				res.Reconnecting = true
				res.GraceMs = m.reconnect.GracePeriod().Milliseconds()
				return
			}
		}

		if r.WasReady || res.Remaining != nil {
			clearPeersAndDissolve(r)
			m.destroyLocked(r, now)
			res.Dissolved = true
			return
		}

		if len(r.Peers) == 0 && !m.reconnect.HasActive(roomID, now) {
			m.destroyLocked(r, now)
		}
	})
	return res
}

func (m *Manager) Dissolve(roomID, actorSlot, peerID string) (other *Peer) {
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
		if !hasMatchingPeer(r, actorSlot, peerID) {
			return
		}
		for slot, peer := range r.Peers {
			if slot != actorSlot {
				other = peer
			}
		}
		clearPeersAndDissolve(r)
		m.destroyLocked(r, now)
	})
	return other
}

func (m *Manager) ReportMACFailure(roomID, reporterSlot, peerID string) (destroyed bool, kicked *Peer) {
	var toClose []PeerConn
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
		if !hasMatchingPeer(r, reporterSlot, peerID) {
			return
		}
		r.MACFailures++
		for slot, p := range r.Peers {
			if slot != reporterSlot {
				kicked = p
				delete(r.Peers, slot)
				break
			}
		}
		if r.MACFailures >= m.cfg.MaxMACFailures {
			for _, p := range r.Peers {
				toClose = append(toClose, p.Conn)
			}
			m.destroyLocked(r, now)
			destroyed = true
		}
	})
	for _, conn := range toClose {
		_ = conn.Close(errs.Kicked.WSCode, string(errs.Kicked.Code))
	}
	return destroyed, kicked
}

func (m *Manager) KickAndReset(roomID, actorSlot, peerID string) (other *Peer) {
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
		if !hasMatchingPeer(r, actorSlot, peerID) {
			return
		}
		for slot, p := range r.Peers {
			if slot != actorSlot {
				other = p
				delete(r.Peers, slot)
			}
		}
		r.VerifyReady = make(map[string]bool, 2)
		r.WasReady = false
		m.reconnect.ClearRoom(roomID)
		m.log.Info("room reset by peer", "room", logger.MaskRoomID(roomID), "at", now.Unix())
	})
	return other
}

func (m *Manager) MarkVerifyReady(roomID, slot, peerID string) (peers []*Peer) {
	m.withRoomLock(roomID, func(r *Room, _ time.Time) {
		if !hasMatchingPeer(r, slot, peerID) {
			return
		}
		if r.VerifyReady == nil {
			r.VerifyReady = make(map[string]bool, 2)
		}
		r.VerifyReady[slot] = true
		if len(r.Peers) != 2 || !r.VerifyReady["host"] || !r.VerifyReady["guest"] {
			return
		}
		r.VerifyReady = make(map[string]bool, 2)
		peers = make([]*Peer, 0, 2)
		if host, ok := r.Peers["host"]; ok {
			peers = append(peers, host)
		}
		if guest, ok := r.Peers["guest"]; ok {
			peers = append(peers, guest)
		}
	})
	return peers
}

func (m *Manager) TouchPong(roomID, slot, peerID string) {
	m.withRoomLock(roomID, func(r *Room, now time.Time) {
		if p, exists := r.Peers[slot]; exists && p.ID == peerID {
			p.LastPong = now
		}
	})
}

func randomHex(bytesLen int) (string, error) {
	b := make([]byte, bytesLen)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
