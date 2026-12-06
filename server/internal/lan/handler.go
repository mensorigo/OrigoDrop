package lan

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"origodrop/server/internal/config"
	"origodrop/server/internal/errs"
	"origodrop/server/internal/middleware"
)

type wsConnWrapper struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

func (w *wsConnWrapper) SendText(ctx context.Context, data []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.conn.Write(ctx, websocket.MessageText, data)
}

func (w *wsConnWrapper) Close(code int, reason string) error {
	return w.conn.Close(websocket.StatusCode(code), reason)
}

func StatusHandler(cfg config.LANConfig) http.HandlerFunc {
	resp := StatusResponse{
		Enabled:           cfg.Enabled,
		InviteTimeoutMs:   cfg.InviteTimeout.Milliseconds(),
		InviteCooldownMs:  cfg.InviteCooldown.Milliseconds(),
		DeclineCooldownMs: cfg.DeclineCooldown.Milliseconds(),
	}
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			errs.WriteHTTP(w, errs.MethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(resp)
	}
}

type Handler struct {
	hub            *Hub
	extractor      *middleware.ClientIPExtractor
	cfg            config.LANConfig
	allowedOrigins []string
	log            *slog.Logger
	draining       atomic.Bool
}

func NewHandler(
	hub *Hub,
	extractor *middleware.ClientIPExtractor,
	cfg config.LANConfig,
	allowedOrigins []string,
	log *slog.Logger,
) *Handler {
	return &Handler{
		hub:            hub,
		extractor:      extractor,
		cfg:            cfg,
		allowedOrigins: allowedOrigins,
		log:            log,
	}
}

func (h *Handler) SetDraining(v bool) {
	h.draining.Store(v)
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !h.isOriginAllowed(r) {
		errs.WriteHTTP(w, errs.OriginForbidden)
		return
	}
	if h.draining.Load() {
		w.Header().Set("Retry-After", "5")
		http.Error(w, "server draining", http.StatusServiceUnavailable)
		return
	}

	groupKey := h.extractor.ExtractPrefix(r)
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		return
	}
	defer func() {
		_ = conn.CloseNow()
	}()

	maxBytes := h.cfg.MaxMessageBytes
	if maxBytes <= 0 {
		maxBytes = 4096
	}
	conn.SetReadLimit(maxBytes)
	wrapper := &wsConnWrapper{conn: conn}

	hello, ok := h.readHello(r.Context(), conn)
	if !ok {
		_ = wrapper.Close(errs.BadRequest.WSCode, string(errs.BadRequest.Code))
		return
	}

	entry, existingPeers, notifyConns, registered := h.hub.Register(
		groupKey,
		hello.Device,
		hello.OS,
		hello.Pub,
		wrapper,
	)
	if !registered {
		_ = wrapper.Close(errs.MaxRooms.WSCode, string(errs.MaxRooms.Code))
		return
	}

	defer func() {
		remaining := h.hub.Unregister(groupKey, entry.info.ID)
		leftEnv := Envelope{V: 1, Type: "peer_left", PeerID: entry.info.ID}
		for _, target := range remaining {
			target := target
			go h.sendEnvelope(target, leftEnv)
		}
	}()

	peerCopy := entry.info
	joinedEnv := Envelope{V: 1, Type: "peer_joined", Peer: &peerCopy}
	for _, target := range notifyConns {
		target := target
		go h.sendEnvelope(target, joinedEnv)
	}

	h.sendEnvelope(wrapper, Envelope{
		V:     1,
		Type:  "welcome",
		Self:  &peerCopy,
		Peers: existingPeers,
	})

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	h.startPingLoop(ctx, wrapper)
	h.readLoop(ctx, conn, entry)
}

func (h *Handler) readHello(parent context.Context, conn *websocket.Conn) (Envelope, bool) {
	timeout := h.cfg.WriteTimeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	msgType, data, err := conn.Read(ctx)
	if err != nil || msgType != websocket.MessageText {
		return Envelope{}, false
	}
	var env Envelope
	if err := json.Unmarshal(data, &env); err != nil {
		return Envelope{}, false
	}
	if env.V != 1 || env.Type != "hello" || len(env.Pub) < 32 || len(env.Pub) > 256 {
		return Envelope{}, false
	}
	return env, true
}

func (h *Handler) readLoop(ctx context.Context, conn *websocket.Conn, entry *peerEntry) {
	for {
		msgType, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		if msgType != websocket.MessageText {
			continue
		}
		if !entry.msgRate.Allow() {
			_ = entry.conn.Close(errs.RateLimited.WSCode, string(errs.RateLimited.Code))
			return
		}
		var env Envelope
		if err := json.Unmarshal(data, &env); err != nil || env.V != 1 {
			continue
		}
		switch env.Type {
		case "ping":
			h.sendEnvelope(entry.conn, Envelope{V: 1, Type: "pong"})
		case "pong":
			continue
		case "pair_request":
			if env.TargetID == "" || env.InviteID == "" || len(env.Pub) < 32 || len(env.Pub) > 256 {
				continue
			}
			senderInfo, targetConn, errReason := h.hub.ResolveTarget(
				entry.groupKey,
				entry.info.ID,
				env.TargetID,
				true,
				time.Now(),
			)
			if errReason != "" {
				h.sendEnvelope(entry.conn, Envelope{
					V:        1,
					Type:     "pair_decline",
					FromID:   env.TargetID,
					InviteID: env.InviteID,
					Reason:   errReason,
				})
				continue
			}
			h.sendEnvelope(targetConn, Envelope{
				V:          1,
				Type:       "pair_request",
				FromID:     senderInfo.ID,
				FromName:   senderInfo.Name,
				FromDevice: senderInfo.Device,
				FromOS:     senderInfo.OS,
				Pub:        env.Pub,
				InviteID:   env.InviteID,
			})
		case "pair_accept":
			if env.TargetID == "" || env.InviteID == "" || len(env.Pub) < 32 || len(env.Pub) > 256 {
				continue
			}
			senderInfo, targetConn, errReason := h.hub.ResolveTarget(
				entry.groupKey,
				entry.info.ID,
				env.TargetID,
				false,
				time.Now(),
			)
			if errReason != "" {
				continue
			}
			h.sendEnvelope(targetConn, Envelope{
				V:        1,
				Type:     "pair_accept",
				FromID:   senderInfo.ID,
				Pub:      env.Pub,
				InviteID: env.InviteID,
			})
		case "pair_decline":
			if env.TargetID == "" || env.InviteID == "" {
				continue
			}
			senderInfo, targetConn, errReason := h.hub.ResolveTarget(
				entry.groupKey,
				entry.info.ID,
				env.TargetID,
				false,
				time.Now(),
			)
			if errReason != "" {
				continue
			}
			reason := clampLabel(env.Reason, 24)
			if reason == "" {
				reason = "declined"
			}
			h.hub.RecordDecline(entry.groupKey, entry.info.ID, env.TargetID, reason, time.Now())
			h.sendEnvelope(targetConn, Envelope{
				V:        1,
				Type:     "pair_decline",
				FromID:   senderInfo.ID,
				InviteID: env.InviteID,
				Reason:   reason,
			})
		case "pair_secret":
			if env.TargetID == "" || env.InviteID == "" || env.Ciphertext == "" || env.IV == "" {
				continue
			}
			if len(env.Ciphertext) > 512 || len(env.IV) > 64 {
				continue
			}
			senderInfo, targetConn, errReason := h.hub.ResolveTarget(
				entry.groupKey,
				entry.info.ID,
				env.TargetID,
				false,
				time.Now(),
			)
			if errReason != "" {
				continue
			}
			h.sendEnvelope(targetConn, Envelope{
				V:          1,
				Type:       "pair_secret",
				FromID:     senderInfo.ID,
				InviteID:   env.InviteID,
				Ciphertext: env.Ciphertext,
				IV:         env.IV,
			})
		}
	}
}

func (h *Handler) startPingLoop(ctx context.Context, conn PeerConn) {
	interval := h.cfg.HeartbeatInterval
	if interval <= 0 {
		interval = 25 * time.Second
	}
	ticker := time.NewTicker(interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				h.sendEnvelope(conn, Envelope{V: 1, Type: "ping"})
			}
		}
	}()
}

func (h *Handler) sendEnvelope(conn PeerConn, env Envelope) {
	b, err := json.Marshal(env)
	if err != nil {
		return
	}
	timeout := h.cfg.WriteTimeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	_ = conn.SendText(ctx, b)
}

func (h *Handler) isOriginAllowed(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if len(h.allowedOrigins) > 0 {
		for _, allowed := range h.allowedOrigins {
			if strings.EqualFold(origin, allowed) {
				return true
			}
		}
		return false
	}
	return strings.EqualFold(u.Host, r.Host)
}
