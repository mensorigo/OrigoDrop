package ws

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
	"origodrop/server/internal/room"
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

func (w *wsConnWrapper) SendBinary(ctx context.Context, data []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.conn.Write(ctx, websocket.MessageBinary, data)
}

func (w *wsConnWrapper) Close(code int, reason string) error {
	return w.conn.Close(websocket.StatusCode(code), reason)
}

type Handler struct {
	rooms     *room.Manager
	budget    *RelayBudget
	roomQuota *RoomRelayQuota
	extractor *middleware.ClientIPExtractor
	cfg       config.Config
	log       *slog.Logger
	draining  atomic.Bool
}

func (h *Handler) SetDraining(v bool) {
	h.draining.Store(v)
}

func NewHandler(
	rooms *room.Manager,
	budget *RelayBudget,
	extractor *middleware.ClientIPExtractor,
	cfg config.Config,
	log *slog.Logger,
) *Handler {
	roomQuota := NewRoomRelayQuota(cfg.Relay)
	rooms.SetOnRoomDestroyed(roomQuota.Delete)
	return &Handler{
		rooms:     rooms,
		budget:    budget,
		roomQuota: roomQuota,
		extractor: extractor,
		cfg:       cfg,
		log:       log,
	}
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !h.isOriginAllowed(r) {
		errs.WriteHTTP(w, errs.OriginForbidden)
		return
	}

	roomID := r.PathValue("roomId")
	if h.draining.Load() && !h.rooms.HasRoom(roomID) {
		w.Header().Set("Retry-After", "5")
		http.Error(w, "server draining", http.StatusServiceUnavailable)
		return
	}
	ipPrefix := h.extractor.ExtractPrefix(r)

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		return
	}
	defer func() {
		_ = conn.CloseNow()
	}()

	conn.SetReadLimit(h.cfg.Relay.MaxFrameBytes)
	wrapper := &wsConnWrapper{conn: conn}

	reconnectSlot := r.URL.Query().Get("slot")
	reconnectToken := r.URL.Query().Get("token")
	joined, appErr := h.rooms.JoinWithResume(roomID, ipPrefix, wrapper, reconnectSlot, reconnectToken)
	if appErr != nil {
		h.sendErrorAndClose(wrapper, *appErr)
		return
	}

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	var intentionalLeave atomic.Bool

	defer func() {
		leaveRes := h.rooms.Leave(roomID, joined.Peer.Slot, joined.Peer.ID, intentionalLeave.Load())
		if leaveRes.Remaining != nil {
			if leaveRes.Reconnecting {
				h.sendEnvelope(leaveRes.Remaining.Conn, room.Envelope{
					V:       1,
					Type:    "peer_reconnecting",
					GraceMs: leaveRes.GraceMs,
				})
			} else if leaveRes.Dissolved {
				h.sendEnvelope(leaveRes.Remaining.Conn, room.Envelope{V: 1, Type: "room_dissolved"})
				_ = leaveRes.Remaining.Conn.Close(errs.RoomDissolved.WSCode, string(errs.RoomDissolved.Code))
			}
		}
	}()

	if other := h.rooms.OtherPeer(joined.RoomID, joined.Peer.Slot); other != nil {
		h.sendEnvelope(other.Conn, room.Envelope{
			V:         1,
			Type:      "peer_joined",
			PeerCount: joined.PeerCount,
			Restored:  joined.Restored,
		})
	}

	h.sendEnvelope(wrapper, room.Envelope{
		V:           1,
		Type:        "joined",
		Role:        joined.Peer.Slot,
		PeerCount:   joined.PeerCount,
		ResumeToken: joined.Peer.ResumeToken,
		Restored:    joined.Restored,
	})

	h.startPingLoop(ctx, joined.RoomID, joined.Peer)
	h.readLoop(ctx, joined.RoomID, joined.Peer, &intentionalLeave)
}

func (h *Handler) readLoop(ctx context.Context, roomID string, peer *room.Peer, intentionalLeave *atomic.Bool) {
	for {
		msgType, data, err := peer.Conn.(*wsConnWrapper).conn.Read(ctx)
		if err != nil {
			status := websocket.CloseStatus(err)
			if status == websocket.StatusNormalClosure {
				intentionalLeave.Store(true)
			}
			return
		}

		h.rooms.TouchPong(roomID, peer.Slot, peer.ID)

		if msgType == websocket.MessageBinary {
			if !h.cfg.Relay.Enabled {
				if !peer.MsgRate.Allow() {
					h.sendErrorAndClose(peer.Conn, errs.RateLimited)
					return
				}
				h.sendEnvelope(peer.Conn, room.Envelope{V: 1, Type: "error", Code: errs.ErrRelayDisabled})
				continue
			}
			if !h.forwardBinary(ctx, roomID, peer, data) {
				return
			}
			continue
		}

		if !peer.MsgRate.Allow() {
			h.sendErrorAndClose(peer.Conn, errs.RateLimited)
			return
		}

		var env room.Envelope
		if err := json.Unmarshal(data, &env); err != nil || env.V != 1 {
			continue
		}

		switch env.Type {
		case "ping":
			h.sendEnvelope(peer.Conn, room.Envelope{V: 1, Type: "pong"})
		case "pong":
			h.rooms.TouchPong(roomID, peer.Slot, peer.ID)
		case "mac_fail":
			destroyed, kicked := h.rooms.ReportMACFailure(roomID, peer.Slot, peer.ID)
			if kicked != nil {
				h.sendErrorAndClose(kicked.Conn, errs.Kicked)
			}
			if destroyed {
				return
			}
		case "leave_room":
			intentionalLeave.Store(true)
			return
		case "handshake_timeout":
			if other := h.rooms.Dissolve(roomID, peer.Slot, peer.ID); other != nil {
				h.sendEnvelope(other.Conn, room.Envelope{V: 1, Type: "room_interrupted"})
				_ = other.Conn.Close(errs.ConnInterrupted.WSCode, string(errs.ConnInterrupted.Code))
			}
			return
		case "kick_reset":
			if kicked := h.rooms.KickAndReset(roomID, peer.Slot, peer.ID); kicked != nil {
				h.sendErrorAndClose(kicked.Conn, errs.Kicked)
			}
			h.sendEnvelope(peer.Conn, room.Envelope{V: 1, Type: "room_reset"})
		case "verify_ready":
			if peers := h.rooms.MarkVerifyReady(roomID, peer.Slot, peer.ID); len(peers) == 2 {
				syncMsg := room.Envelope{V: 1, Type: "sync_verified"}
				for _, target := range peers {
					target := target
					go h.sendEnvelope(target.Conn, syncMsg)
				}
			}
		case "ecdh_pub", "key_confirm", "enc_signal":
			if other := h.rooms.OtherPeer(roomID, peer.Slot); other != nil {
				h.forwardText(ctx, other.Conn, data)
			}
		}
	}
}

func (h *Handler) forwardBinary(ctx context.Context, roomID string, sender *room.Peer, data []byte) bool {
	size := int64(len(data))
	if size > h.cfg.Relay.MaxFrameBytes {
		h.sendErrorAndClose(sender.Conn, errs.FrameTooLarge)
		return false
	}

	other := h.rooms.OtherPeer(roomID, sender.Slot)
	if other == nil {
		if !sender.MsgRate.Allow() {
			h.sendErrorAndClose(sender.Conn, errs.RateLimited)
			return false
		}
		return true
	}

	if !h.budget.AllowAndAdd(sender.IPPrefix, size) {
		if !sender.MsgRate.Allow() {
			h.sendErrorAndClose(sender.Conn, errs.RateLimited)
			return false
		}
		h.sendEnvelope(sender.Conn, room.Envelope{V: 1, Type: "error", Code: errs.ErrQuotaExceeded})
		return true
	}

	rateLimiter, ok := h.roomQuota.Consume(roomID, size)
	if !ok {
		if !sender.MsgRate.Allow() {
			h.sendErrorAndClose(sender.Conn, errs.RateLimited)
			return false
		}
		h.sendEnvelope(sender.Conn, room.Envelope{V: 1, Type: "error", Code: errs.ErrQuotaExceeded})
		return true
	}

	if rateLimiter != nil {
		billed := len(data)
		minBilling := h.cfg.Relay.MinRateBillingBytes
		if minBilling > 0 && billed < minBilling {
			billed = minBilling
		}
		if burst := rateLimiter.Burst(); burst > 0 && billed > burst {
			billed = burst
		}
		if err := rateLimiter.WaitN(ctx, billed); err != nil {
			return false
		}
	}

	writeCtx, cancel := context.WithTimeout(ctx, h.cfg.Relay.WriteTimeout)
	defer cancel()
	if err := other.Conn.SendBinary(writeCtx, data); err != nil {
		_ = other.Conn.Close(4008, "write_timeout")
		return false
	}
	return true
}

func (h *Handler) forwardText(ctx context.Context, target room.PeerConn, data []byte) {
	writeCtx, cancel := context.WithTimeout(ctx, h.cfg.Relay.WriteTimeout)
	defer cancel()
	if err := target.SendText(writeCtx, data); err != nil {
		h.log.Debug("forward text failed", "err", err)
	}
}

func (h *Handler) startPingLoop(ctx context.Context, roomID string, peer *room.Peer) {
	interval := h.cfg.Room.HeartbeatTimeout / 3
	minInterval := h.cfg.Relay.MinPingInterval
	if minInterval <= 0 {
		minInterval = 5 * time.Second
	}
	if interval < minInterval {
		interval = minInterval
	}
	ticker := time.NewTicker(interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				h.sendEnvelope(peer.Conn, room.Envelope{V: 1, Type: "ping"})
			}
		}
	}()
}

func (h *Handler) sendEnvelope(conn room.PeerConn, env room.Envelope) {
	b, err := json.Marshal(env)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), h.cfg.Relay.WriteTimeout)
	defer cancel()
	_ = conn.SendText(ctx, b)
}

func (h *Handler) sendErrorAndClose(conn room.PeerConn, appErr errs.AppError) {
	h.sendEnvelope(conn, room.Envelope{
		V:    1,
		Type: "error",
		Code: appErr.Code,
	})
	_ = conn.Close(appErr.WSCode, string(appErr.Code))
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
	if len(h.cfg.Server.AllowedOrigins) > 0 {
		for _, allowed := range h.cfg.Server.AllowedOrigins {
			if strings.EqualFold(origin, allowed) {
				return true
			}
		}
		return false
	}
	return strings.EqualFold(u.Host, r.Host)
}
