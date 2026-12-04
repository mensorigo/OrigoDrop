package ws

import "testing"

func TestRelayBudgetLimits(t *testing.T) {
	b := NewRelayBudget(100, 150)

	if !b.AllowAndAdd("10.0.0.1", 60) {
		t.Fatalf("expected 60 bytes allowed")
	}
	if b.AllowAndAdd("10.0.0.1", 50) {
		t.Fatalf("expected IP daily budget exceeded")
	}
	if !b.AllowAndAdd("10.0.0.2", 80) {
		t.Fatalf("expected second IP allowed within global budget")
	}
	if b.AllowAndAdd("10.0.0.2", 20) {
		t.Fatalf("expected global daily budget exceeded")
	}
}
