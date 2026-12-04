package notice

import (
	"path/filepath"
	"testing"
	"time"
)

func TestStoreMaxThreeAndSince(t *testing.T) {
	store, err := NewStore("")
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}
	base := time.Unix(1700000000, 0)
	store.now = func() time.Time { return base }

	for i := 1; i <= 5; i++ {
		if _, err := store.Add("t", "m", "info", time.Hour); err != nil {
			t.Fatalf("Add %d failed: %v", i, err)
		}
	}

	all := store.ListSince(0)
	if len(all) != 3 {
		t.Fatalf("expected 3 notices, got %d", len(all))
	}
	if all[0].ID != 3 || all[1].ID != 4 || all[2].ID != 5 {
		t.Fatalf("unexpected notice IDs: %+v", all)
	}

	recent := store.ListSince(4)
	if len(recent) != 1 || recent[0].ID != 5 {
		t.Fatalf("expected only notice 5 after since=4, got %+v", recent)
	}
}

func TestStoreExpiryAndPersistence(t *testing.T) {
	path := filepath.Join(t.TempDir(), "notices.json")
	store, err := NewStore(path)
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}
	now := time.Now().Truncate(time.Second)
	store.now = func() time.Time { return now }

	n1, err := store.Add("short", "expires soon", "warning", 2*time.Minute)
	if err != nil {
		t.Fatalf("Add n1 failed: %v", err)
	}
	n2, err := store.Add("long", "stays active", "info", time.Hour)
	if err != nil {
		t.Fatalf("Add n2 failed: %v", err)
	}

	now = now.Add(5 * time.Minute)
	active := store.ListSince(0)
	if len(active) != 1 || active[0].ID != n2.ID {
		t.Fatalf("expected only n2 active after 5m, got %+v (n1=%d)", active, n1.ID)
	}

	reloaded, err := NewStore(path)
	if err != nil {
		t.Fatalf("reload failed: %v", err)
	}
	reloaded.now = func() time.Time { return now }
	reloadedList := reloaded.ListSince(0)
	if len(reloadedList) != 1 || reloadedList[0].ID != n2.ID {
		t.Fatalf("expected reloaded store to keep n2, got %+v", reloadedList)
	}
}
