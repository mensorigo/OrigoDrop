package ws

import (
	"testing"

	"origodrop/server/internal/config"
)

func TestRoomRelayQuotaConsumeAndDelete(t *testing.T) {
	q := NewRoomRelayQuota(config.RelayConfig{
		MaxFrameBytes:    256 * 1024,
		RoomRateBytesSec: 1024 * 1024,
		RoomQuotaBytes:   1000,
	})

	limiter, ok := q.Consume("roomA", 600)
	if !ok || limiter == nil {
		t.Fatalf("expected first consume to succeed with limiter, got ok=%v limiter=%v", ok, limiter)
	}
	if _, ok := q.Consume("roomA", 500); ok {
		t.Fatal("expected consume exceeding RoomQuotaBytes to fail")
	}

	q.Delete("roomA")
	if _, ok := q.Consume("roomA", 900); !ok {
		t.Fatal("expected quota reset after room deletion")
	}
}
