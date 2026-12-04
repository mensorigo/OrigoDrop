package stats

import (
	"path/filepath"
	"testing"
)

func TestStoreCountersAndBounds(t *testing.T) {
	s := NewStore()
	s.RecordVisit()
	s.RecordVisit()

	if !s.RecordTransfer(1024) {
		t.Fatal("expected valid transfer to succeed")
	}
	if !s.RecordTransfer(0) {
		t.Fatal("expected zero-byte transfer to succeed")
	}
	if s.RecordTransfer(MaxSingleTransferBytes + 1) {
		t.Fatal("expected oversized transfer to be rejected")
	}

	snap := s.Snapshot(3)
	if snap.Visits != 2 {
		t.Fatalf("expected 2 visits, got %d", snap.Visits)
	}
	if snap.Transfers != 2 {
		t.Fatalf("expected 2 transfers, got %d", snap.Transfers)
	}
	if snap.TotalBytes != 1024 {
		t.Fatalf("expected 1024 bytes, got %d", snap.TotalBytes)
	}
	if snap.ActiveRooms != 3 {
		t.Fatalf("expected 3 active rooms, got %d", snap.ActiveRooms)
	}
}

func TestStoreFilePersistenceRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "stats.json")
	s1, err := NewStoreWithFile(path)
	if err != nil {
		t.Fatalf("unexpected init error: %v", err)
	}
	s1.RecordVisit()
	s1.RecordVisit()
	s1.RecordVisit()
	s1.RecordTransfer(4096)

	if err := s1.Flush(); err != nil {
		t.Fatalf("flush failed: %v", err)
	}

	s2, err := NewStoreWithFile(path)
	if err != nil {
		t.Fatalf("reload failed: %v", err)
	}
	snap := s2.Snapshot(0)
	if snap.Visits != 3 || snap.Transfers != 1 || snap.TotalBytes != 4096 {
		t.Fatalf("unexpected reloaded stats: %+v", snap)
	}
}
