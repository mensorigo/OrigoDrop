package lan

import (
	"crypto/rand"
	"encoding/hex"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"origodrop/server/internal/config"
)

var aliasAdjectives = []string{
	"Amber", "Azure", "Brisk", "Cedar", "Clear", "Cobalt", "Coral", "Crisp",
	"Dusk", "Ember", "Frost", "Golden", "Harbor", "Ivory", "Jade", "Linen",
	"Lunar", "Maple", "Misty", "Nordic", "Opal", "Pine", "Quiet", "River",
	"Sage", "Silver", "Solar", "Stone", "Swift", "Velvet", "Warm", "Willow",
}

var aliasNouns = []string{
	"Badger", "Crane", "Dolphin", "Eagle", "Falcon", "Finch", "Fox", "Hawk",
	"Heron", "Ibex", "Kestrel", "Koala", "Lark", "Lynx", "Marten", "Osprey",
	"Otter", "Owl", "Panda", "Puffin", "Quail", "Raven", "Robin", "Seal",
	"Sparrow", "Stag", "Swan", "Swift", "Tern", "Tiger", "Whale", "Wren",
}

type peerEntry struct {
	info          PeerInfo
	groupKey      string
	conn          PeerConn
	msgRate       *rate.Limiter
	lastInvite    time.Time
	declinedUntil map[string]time.Time
}

type Hub struct {
	mu     sync.Mutex
	groups map[string]map[string]*peerEntry
	cfg    config.LANConfig
}

func NewHub(cfg config.LANConfig) *Hub {
	if cfg.MaxPeersPerGroup <= 0 {
		cfg.MaxPeersPerGroup = 16
	}
	if cfg.MaxGroups <= 0 {
		cfg.MaxGroups = 2000
	}
	if cfg.MaxFramesSec <= 0 {
		cfg.MaxFramesSec = 20
	}
	return &Hub{
		groups: make(map[string]map[string]*peerEntry),
		cfg:    cfg,
	}
}

func (h *Hub) Register(groupKey, device, osName, pub string, conn PeerConn) (*peerEntry, []PeerInfo, []PeerConn, bool) {
	id, err := randomHex(8)
	if err != nil {
		return nil, nil, nil, false
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	grp, exists := h.groups[groupKey]
	if !exists {
		if len(h.groups) >= h.cfg.MaxGroups {
			return nil, nil, nil, false
		}
		grp = make(map[string]*peerEntry)
		h.groups[groupKey] = grp
	}
	if len(grp) >= h.cfg.MaxPeersPerGroup {
		return nil, nil, nil, false
	}

	name := uniqueAlias(grp)
	entry := &peerEntry{
		info: PeerInfo{
			ID:     id,
			Name:   name,
			Device: clampLabel(device, 24),
			OS:     clampLabel(osName, 32),
			Pub:    pub,
		},
		groupKey:      groupKey,
		conn:          conn,
		msgRate:       rate.NewLimiter(rate.Limit(h.cfg.MaxFramesSec), h.cfg.MaxFramesSec*2),
		declinedUntil: make(map[string]time.Time),
	}

	existingPeers := make([]PeerInfo, 0, len(grp))
	notifyConns := make([]PeerConn, 0, len(grp))
	for _, p := range grp {
		existingPeers = append(existingPeers, p.info)
		notifyConns = append(notifyConns, p.conn)
	}
	grp[id] = entry

	return entry, existingPeers, notifyConns, true
}

func (h *Hub) Unregister(groupKey, peerID string) []PeerConn {
	h.mu.Lock()
	defer h.mu.Unlock()

	grp, ok := h.groups[groupKey]
	if !ok {
		return nil
	}
	if _, exists := grp[peerID]; !exists {
		return nil
	}
	delete(grp, peerID)
	if len(grp) == 0 {
		delete(h.groups, groupKey)
		return nil
	}
	notifyConns := make([]PeerConn, 0, len(grp))
	for _, p := range grp {
		notifyConns = append(notifyConns, p.conn)
	}
	return notifyConns
}

func (h *Hub) ResolveTarget(groupKey, fromID, targetID string, checkInviteCooldown bool, now time.Time) (PeerInfo, PeerConn, string) {
	h.mu.Lock()
	defer h.mu.Unlock()

	grp, ok := h.groups[groupKey]
	if !ok {
		return PeerInfo{}, nil, "not_found"
	}
	sender, ok := grp[fromID]
	if !ok {
		return PeerInfo{}, nil, "not_found"
	}
	target, ok := grp[targetID]
	if !ok || targetID == fromID {
		return PeerInfo{}, nil, "not_found"
	}
	if checkInviteCooldown {
		if until, ok := sender.declinedUntil[targetID]; ok {
			if now.Before(until) {
				return PeerInfo{}, nil, "decline_cooldown"
			}
			delete(sender.declinedUntil, targetID)
		}
		if h.cfg.InviteCooldown > 0 && !sender.lastInvite.IsZero() && now.Sub(sender.lastInvite) < h.cfg.InviteCooldown {
			return PeerInfo{}, nil, "cooldown"
		}
		sender.lastInvite = now
	}
	return sender.info, target.conn, ""
}

func (h *Hub) RecordDecline(groupKey, actorID, targetID, reason string, now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()

	grp, ok := h.groups[groupKey]
	if !ok {
		return
	}
	if reason == "cancelled" {
		if actor, exists := grp[actorID]; exists {
			actor.lastInvite = time.Time{}
		}
		return
	}
	if requester, exists := grp[targetID]; exists {
		requester.lastInvite = time.Time{}
		if h.cfg.DeclineCooldown > 0 {
			requester.declinedUntil[actorID] = now.Add(h.cfg.DeclineCooldown)
		}
	}
}

func (h *Hub) CloseAll() {
	h.mu.Lock()
	conns := make([]PeerConn, 0)
	for _, grp := range h.groups {
		for _, p := range grp {
			conns = append(conns, p.conn)
		}
	}
	h.groups = make(map[string]map[string]*peerEntry)
	h.mu.Unlock()

	for _, c := range conns {
		_ = c.Close(1001, "server_shutdown")
	}
}

func uniqueAlias(grp map[string]*peerEntry) string {
	used := make(map[string]struct{}, len(grp))
	for _, p := range grp {
		used[p.info.Name] = struct{}{}
	}
	for i := 0; i < 8; i++ {
		name := randomAlias()
		if _, taken := used[name]; !taken {
			return name
		}
	}
	return randomAlias()
}

func randomAlias() string {
	var b [2]byte
	_, _ = rand.Read(b[:])
	adj := aliasAdjectives[int(b[0])%len(aliasAdjectives)]
	noun := aliasNouns[int(b[1])%len(aliasNouns)]
	return adj + " " + noun
}

func clampLabel(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen]
}

func randomHex(bytesLen int) (string, error) {
	b := make([]byte, bytesLen)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
