package reconnect

import (
	"testing"
	"time"
)

func TestNoopServiceDisabled(t *testing.T) {
	svc := NewService(false, 20*time.Second)
	if svc.Enabled() {
		t.Fatal("expected disabled service")
	}
	if svc.NewToken() != "" {
		t.Fatal("expected empty token from noop service")
	}
	now := time.Now()
	if _, ok := svc.Reserve("room1", "host", "tok", now); ok {
		t.Fatal("expected reserve to fail on noop service")
	}
	if svc.Claim("room1", "host", "tok", now) {
		t.Fatal("expected claim to fail on noop service")
	}
	if svc.HasActive("room1", now) {
		t.Fatal("expected no active reservations on noop service")
	}
}

func TestMemoryServiceLifecycle(t *testing.T) {
	svc := NewService(true, 20*time.Second)
	if !svc.Enabled() {
		t.Fatal("expected enabled service")
	}
	tok := svc.NewToken()
	if len(tok) != 32 {
		t.Fatalf("expected 32 hex chars token, got %d", len(tok))
	}

	t0 := time.Now()
	exp, ok := svc.Reserve("roomA", "host", tok, t0)
	if !ok || !exp.Equal(t0.Add(20*time.Second)) {
		t.Fatalf("unexpected reserve result: ok=%v exp=%v", ok, exp)
	}
	if !svc.HasActive("roomA", t0.Add(5*time.Second)) {
		t.Fatal("expected active reservation within grace period")
	}
	if svc.Claim("roomA", "host", "wrong-token", t0.Add(5*time.Second)) {
		t.Fatal("expected wrong token to be rejected")
	}
	if !svc.Claim("roomA", "host", tok, t0.Add(10*time.Second)) {
		t.Fatal("expected valid token claim to succeed")
	}
	if svc.Claim("roomA", "host", tok, t0.Add(11*time.Second)) {
		t.Fatal("expected token to be single-use")
	}
	if svc.HasActive("roomA", t0.Add(11*time.Second)) {
		t.Fatal("expected no active reservation after claim")
	}
}

func TestMemoryServiceExpiryAndClear(t *testing.T) {
	svc := NewService(true, 10*time.Second)
	t0 := time.Now()
	_, _ = svc.Reserve("room1", "host", "tok1", t0)
	_, _ = svc.Reserve("room2", "guest", "tok2", t0)

	svc.ClearRoom("room2")
	if svc.HasActive("room2", t0.Add(time.Second)) {
		t.Fatal("expected room2 cleared")
	}

	if expired := svc.Expire(t0.Add(5 * time.Second)); len(expired) != 0 {
		t.Fatalf("expected no expired rooms yet, got %v", expired)
	}
	expired := svc.Expire(t0.Add(11 * time.Second))
	if len(expired) != 1 || expired[0] != "room1" {
		t.Fatalf("expected room1 expired, got %v", expired)
	}
	if svc.Claim("room1", "host", "tok1", t0.Add(11*time.Second)) {
		t.Fatal("expected expired reservation claim to fail")
	}
}
