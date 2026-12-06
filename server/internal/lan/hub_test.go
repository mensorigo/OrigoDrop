package lan

import (
	"context"
	"testing"
	"time"

	"origodrop/server/internal/config"
)

type mockConn struct {
	closed bool
}

func (m *mockConn) SendText(_ context.Context, _ []byte) error { return nil }
func (m *mockConn) Close(_ int, _ string) error {
	m.closed = true
	return nil
}

func TestHubGroupIsolationCapAndCooldown(t *testing.T) {
	cfg := config.LANConfig{
		Enabled:          true,
		MaxPeersPerGroup: 2,
		MaxGroups:        10,
		InviteCooldown:   5 * time.Second,
		DeclineCooldown:  time.Minute,
		MaxFramesSec:     20,
	}
	hub := NewHub(cfg)

	p1, peers1, notify1, ok1 := hub.Register("192.168.1.1", "desktop", "Windows", "PUB_1_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", &mockConn{})
	if !ok1 || len(peers1) != 0 || len(notify1) != 0 {
		t.Fatalf("unexpected first register: ok=%v peers=%d notify=%d", ok1, len(peers1), len(notify1))
	}

	p2, peers2, notify2, ok2 := hub.Register("192.168.1.1", "mobile", "iOS", "PUB_2_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", &mockConn{})
	if !ok2 || len(peers2) != 1 || peers2[0].ID != p1.info.ID || len(notify2) != 1 {
		t.Fatalf("unexpected second register: ok=%v peers=%+v notify=%d", ok2, peers2, len(notify2))
	}

	if _, _, _, ok3 := hub.Register("192.168.1.1", "desktop", "macOS", "PUB_3_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", &mockConn{}); ok3 {
		t.Fatal("expected 3rd peer in group to be rejected by MaxPeersPerGroup")
	}

	pOther, peersOther, _, okOther := hub.Register("10.0.0.1", "desktop", "Linux", "PUB_4_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", &mockConn{})
	if !okOther || len(peersOther) != 0 {
		t.Fatalf("expected isolated group for different IP, got ok=%v peers=%d", okOther, len(peersOther))
	}

	now := time.Now()
	if _, _, reason := hub.ResolveTarget("192.168.1.1", p1.info.ID, pOther.info.ID, true, now); reason != "not_found" {
		t.Fatalf("expected cross-group target to fail with not_found, got %q", reason)
	}

	if _, _, reason := hub.ResolveTarget("192.168.1.1", p1.info.ID, p2.info.ID, true, now); reason != "" {
		t.Fatalf("expected first invite to succeed, got %q", reason)
	}
	if _, _, reason := hub.ResolveTarget("192.168.1.1", p1.info.ID, p2.info.ID, true, now.Add(2*time.Second)); reason != "cooldown" {
		t.Fatalf("expected second invite within cooldown to fail with cooldown, got %q", reason)
	}
	if _, _, reason := hub.ResolveTarget("192.168.1.1", p1.info.ID, p2.info.ID, true, now.Add(6*time.Second)); reason != "" {
		t.Fatalf("expected invite after cooldown to succeed, got %q", reason)
	}

	hub.RecordDecline("192.168.1.1", p1.info.ID, p2.info.ID, "cancelled", now.Add(7*time.Second))
	if _, _, reason := hub.ResolveTarget("192.168.1.1", p1.info.ID, p2.info.ID, true, now.Add(7*time.Second)); reason != "" {
		t.Fatalf("expected active cancel to clear invite cooldown, got %q", reason)
	}

	hub.RecordDecline("192.168.1.1", p2.info.ID, p1.info.ID, "declined", now.Add(8*time.Second))
	if _, _, reason := hub.ResolveTarget("192.168.1.1", p1.info.ID, p2.info.ID, true, now.Add(30*time.Second)); reason != "decline_cooldown" {
		t.Fatalf("expected decline cooldown within 1m, got %q", reason)
	}
	if _, _, reason := hub.ResolveTarget("192.168.1.1", p1.info.ID, p2.info.ID, true, now.Add(70*time.Second)); reason != "" {
		t.Fatalf("expected invite after decline cooldown to succeed, got %q", reason)
	}

	rem := hub.Unregister("192.168.1.1", p1.info.ID)
	if len(rem) != 1 {
		t.Fatalf("expected 1 remaining peer after unregister, got %d", len(rem))
	}
	rem2 := hub.Unregister("192.168.1.1", p2.info.ID)
	if len(rem2) != 0 {
		t.Fatalf("expected 0 remaining peers after last unregister, got %d", len(rem2))
	}
}
