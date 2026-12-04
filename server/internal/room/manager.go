package room

import (
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"livedrop/server/internal/config"
	"livedrop/server/internal/errs"
	"livedrop/server/internal/logger"
)

type Manager struct {
	mu          sync.RWMutex
	rooms       map[string]*Room
	ipRooms     map[string]int
	blacklist   map[string]time.Time
	cfg         config.RoomConfig
	relayCfg    config.RelayConfig
	log         *slog.Logger
}

func NewManager(cfg config.RoomConfig, relayCfg config.RelayConfig, log *slog.Logger) *Manager {
	return &Manager{
		rooms:     make(map[string]*Room),
		ipRooms:   make(map[string]int),
		blacklist: make(map[string]time.Time),
		cfg:       cfg,
		relayCfg:  relayCfg,
		log:       log,
	}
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

func (m *Manager) Join(roomID, ipPrefix, reconnectSlot string, conn PeerConn) (*JoinResult, *errs.AppError) {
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
		var byteLimiter *rate.Limiter
		if m.relayCfg.RoomRateBytesSec > 0 {
			byteLimiter = rate.NewLimiter(rate.Limit(m.relayCfg.RoomRateBytesSec), int(m.relayCfg.MaxFrameBytes)*2)
		}
		r = &Room{
			ID:            roomID,
			CreatedAt:     now,
			CreatorPrefix: ipPrefix,
			Peers:         make(map[string]*Peer, 2),
			GraceSlots:    make(map[string]time.Time, 2),
			VerifyReady:   make(map[string]bool, 2),
			RelayRate:     byteLimiter,
		}
		m.rooms[roomID] = r
		m.ipRooms[ipPrefix]++
	}

	r.Mu.Lock()
	defer r.Mu.Unlock()

	for slot, exp := range r.GraceSlots {
		if !now.Before(exp) {
			delete(r.GraceSlots, slot)
		}
	}

	restored := false
	slot := "host"
	if reconnectSlot != "" {
		if exp, ok := r.GraceSlots[reconnectSlot]; ok && now.Before(exp) {
			delete(r.GraceSlots, reconnectSlot)
			slot = reconnectSlot
			restored = true
		}
	}

	if !restored {
		activeAndReserved := len(r.Peers) + len(r.GraceSlots)
		if activeAndReserved >= 2 {
			e := errs.RoomFull
			return nil, &e
		}
		if len(r.Peers) == 0 && len(r.GraceSlots) == 0 {
			slot = "host"
		} else {
			if _, hasHost := r.Peers["host"]; hasHost {
				slot = "guest"
			} else if _, hasGraceHost := r.GraceSlots["host"]; hasGraceHost {
				slot = "guest"
			} else {
				slot = "host"
			}
		}
	}

	peer := &Peer{
		ID:       randomHex(8),
		Slot:     slot,
		IPPrefix: ipPrefix,
		Conn:     conn,
		LastPong: now,
		JoinedAt: now,
		MsgRate:  rate.NewLimiter(rate.Limit(m.relayCfg.RoomMaxFramesSec), m.relayCfg.RoomMaxFramesSec*2),
	}
	r.Peers[slot] = peer
	if !restored || r.VerifyReady == nil {
		r.VerifyReady = make(map[string]bool, 2)
	} else {
		delete(r.VerifyReady, slot)
	}
	if len(r.Peers) == 2 {
		r.WasReady = true
	}

	m.log.Info("peer joined", "room", logger.MaskRoomID(roomID), "slot", slot, "count", len(r.Peers))

	return &JoinResult{
		Room:      r,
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

func (m *Manager) withRoomReadMap(roomID string, fn func(r *Room, now time.Time)) {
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
	r.GraceSlots = make(map[string]time.Time)
	r.VerifyReady = make(map[string]bool, 2)
	for k := range r.Peers {
		delete(r.Peers, k)
	}
}

func (m *Manager) Leave(roomID, slot, peerID string) (remaining *Peer, dissolved bool) {
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
		if !hasMatchingPeer(r, slot, peerID) {
			return
		}
		delete(r.Peers, slot)
		if r.VerifyReady != nil {
			delete(r.VerifyReady, slot)
		}

		for _, other := range r.Peers {
			remaining = other
			break
		}

		if r.WasReady || remaining != nil {
			clearPeersAndDissolve(r)
			m.destroyLocked(r, now)
			dissolved = true
			return
		}

		if len(r.Peers) == 0 && len(r.GraceSlots) == 0 {
			m.destroyLocked(r, now)
		}
	})
	return remaining, dissolved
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

func (m *Manager) ReportMACFailure(roomID, reporterSlot string) (destroyed bool, kicked *Peer) {
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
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
				_ = p.Conn.Close(errs.Kicked.WSCode, string(errs.Kicked.Code))
			}
			m.destroyLocked(r, now)
			destroyed = true
		}
	})
	return destroyed, kicked
}

func (m *Manager) KickAndReset(roomID, actorSlot string) (other *Peer) {
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
		for slot, p := range r.Peers {
			if slot != actorSlot {
				other = p
				delete(r.Peers, slot)
			}
		}
		r.GraceSlots = make(map[string]time.Time)
		r.VerifyReady = make(map[string]bool, 2)
		r.WasReady = false
		m.log.Info("room reset by peer", "room", logger.MaskRoomID(roomID), "at", now.Unix())
	})
	return other
}

func (m *Manager) MarkVerifyReady(roomID, slot, peerID string) (peers []*Peer) {
	m.withRoomReadMap(roomID, func(r *Room, _ time.Time) {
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
	m.withRoomReadMap(roomID, func(r *Room, now time.Time) {
		if p, exists := r.Peers[slot]; exists && p.ID == peerID {
			p.LastPong = now
		}
	})
}

func randomHex(bytesLen int) string {
	b := make([]byte, bytesLen)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
