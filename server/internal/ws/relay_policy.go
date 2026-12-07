package ws

import (
	"context"

	"golang.org/x/time/rate"

	"origodrop/server/internal/errs"
	"origodrop/server/internal/room"
)

type relayDecision int

const (
	relayAllow relayDecision = iota
	relayRejectContinue
	relayAbortConn
)

func (h *Handler) checkRelayPolicy(ctx context.Context, roomID string, sender *room.Peer, size int64) relayDecision {
	rateLimiter, quotaOk := h.roomQuota.Consume(roomID, size)
	if !h.waitRoomRate(ctx, rateLimiter, int(size)) {
		return relayAbortConn
	}
	if !quotaOk {
		if !sender.MsgRate.Allow() {
			h.sendErrorAndClose(sender.Conn, errs.RateLimited)
			return relayAbortConn
		}
		h.sendEnvelope(sender.Conn, room.Envelope{V: 1, Type: "error", Code: errs.ErrQuotaExceeded})
		return relayRejectContinue
	}
	if !h.budget.AllowAndAdd(sender.IPPrefix, size) {
		if !sender.MsgRate.Allow() {
			h.sendErrorAndClose(sender.Conn, errs.RateLimited)
			return relayAbortConn
		}
		h.sendEnvelope(sender.Conn, room.Envelope{V: 1, Type: "error", Code: errs.ErrQuotaExceeded})
		return relayRejectContinue
	}
	return relayAllow
}

func (h *Handler) waitRoomRate(ctx context.Context, limiter *rate.Limiter, frameBytes int) bool {
	if limiter == nil {
		return true
	}
	billed := frameBytes
	minBilling := h.cfg.Relay.MinRateBillingBytes
	if minBilling > 0 && billed < minBilling {
		billed = minBilling
	}
	if burst := limiter.Burst(); burst > 0 && billed > burst {
		billed = burst
	}
	return limiter.WaitN(ctx, billed) == nil
}
