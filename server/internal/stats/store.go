package stats

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const MaxSingleTransferBytes uint64 = 100 * 1024 * 1024 * 1024

type Snapshot struct {
	Visits      uint64 `json:"visits"`
	Transfers   uint64 `json:"transfers"`
	TotalBytes  uint64 `json:"totalBytes"`
	ActiveRooms int    `json:"activeRooms"`
}

type persistedStats struct {
	Visits     uint64 `json:"visits"`
	Transfers  uint64 `json:"transfers"`
	TotalBytes uint64 `json:"totalBytes"`
}

type Store struct {
	filePath   string
	visits     atomic.Uint64
	transfers  atomic.Uint64
	totalBytes atomic.Uint64
	dirty      atomic.Bool
	saveMu     sync.Mutex
}

func NewStore() *Store {
	return &Store{}
}

func NewStoreWithFile(path string) (*Store, error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" || strings.EqualFold(trimmed, "off") || strings.EqualFold(trimmed, "none") {
		return NewStore(), nil
	}
	s := &Store{filePath: trimmed}
	raw, err := os.ReadFile(trimmed)
	if err != nil {
		if os.IsNotExist(err) {
			return s, nil
		}
		return s, err
	}
	var saved persistedStats
	if err := json.Unmarshal(raw, &saved); err != nil {
		return s, err
	}
	s.visits.Store(saved.Visits)
	s.transfers.Store(saved.Transfers)
	s.totalBytes.Store(saved.TotalBytes)
	return s, nil
}

func (s *Store) RecordVisit() {
	s.visits.Add(1)
	if s.filePath != "" {
		s.dirty.Store(true)
	}
}

func (s *Store) RecordTransfer(bytes uint64) bool {
	if bytes > MaxSingleTransferBytes {
		return false
	}
	s.transfers.Add(1)
	if bytes > 0 {
		s.totalBytes.Add(bytes)
	}
	if s.filePath != "" {
		s.dirty.Store(true)
	}
	return true
}

func (s *Store) Snapshot(activeRooms int) Snapshot {
	return Snapshot{
		Visits:      s.visits.Load(),
		Transfers:   s.transfers.Load(),
		TotalBytes:  s.totalBytes.Load(),
		ActiveRooms: activeRooms,
	}
}

func (s *Store) Flush() error {
	if s.filePath == "" {
		return nil
	}
	if !s.dirty.Swap(false) {
		return nil
	}

	s.saveMu.Lock()
	defer s.saveMu.Unlock()

	payload := persistedStats{
		Visits:     s.visits.Load(),
		Transfers:  s.transfers.Load(),
		TotalBytes: s.totalBytes.Load(),
	}
	encoded, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		s.dirty.Store(true)
		return err
	}
	encoded = append(encoded, '\n')

	dir := filepath.Dir(s.filePath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		s.dirty.Store(true)
		return err
	}

	tmpPath := s.filePath + ".tmp"
	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		s.dirty.Store(true)
		return err
	}
	if _, err := f.Write(encoded); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		s.dirty.Store(true)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		s.dirty.Store(true)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmpPath)
		s.dirty.Store(true)
		return err
	}
	if err := os.Rename(tmpPath, s.filePath); err != nil {
		_ = os.Remove(tmpPath)
		s.dirty.Store(true)
		return err
	}
	return nil
}

func (s *Store) StartAutoSave(ctx context.Context, interval time.Duration, onErr func(error)) {
	if s.filePath == "" || interval <= 0 {
		return
	}
	ticker := time.NewTicker(interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := s.Flush(); err != nil && onErr != nil {
					onErr(err)
				}
			}
		}
	}()
}
