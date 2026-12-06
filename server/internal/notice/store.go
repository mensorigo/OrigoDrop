package notice

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	MaxNotices    = 3
	DefaultTTL    = 24 * time.Hour
	MinTTL        = 1 * time.Minute
	MaxTTL        = 30 * 24 * time.Hour
	MaxTitleRunes = 80
	MaxBodyRunes  = 400
)

type Notice struct {
	ID        uint64 `json:"id"`
	Title     string `json:"title"`
	Message   string `json:"message"`
	Level     string `json:"level"`
	CreatedAt int64  `json:"createdAt"`
	ExpiresAt int64  `json:"expiresAt"`
}

type persistedState struct {
	NextID  uint64   `json:"nextId"`
	Notices []Notice `json:"notices"`
}

type Store struct {
	mu       sync.RWMutex
	nextID   uint64
	notices  []Notice
	filePath string
	now      func() time.Time
}

func NewStore(filePath string) (*Store, error) {
	s := &Store{
		nextID:   1,
		notices:  make([]Notice, 0, MaxNotices),
		filePath: strings.TrimSpace(filePath),
		now:      time.Now,
	}
	if s.filePath == "" {
		return s, nil
	}
	data, err := os.ReadFile(s.filePath)
	if err != nil {
		if os.IsNotExist(err) {
			return s, nil
		}
		return s, err
	}
	var state persistedState
	if err := json.Unmarshal(data, &state); err != nil {
		return s, err
	}
	if state.NextID > 0 {
		s.nextID = state.NextID
	}
	s.notices = state.Notices
	s.pruneExpiredLocked(s.now().UnixMilli())
	if len(s.notices) > MaxNotices {
		s.notices = s.notices[len(s.notices)-MaxNotices:]
	}
	for _, n := range s.notices {
		if n.ID >= s.nextID {
			s.nextID = n.ID + 1
		}
	}
	return s, nil
}

func (s *Store) Add(title, message, level string, ttl time.Duration) (Notice, error) {
	title = trimRunes(strings.TrimSpace(title), MaxTitleRunes)
	message = trimRunes(strings.TrimSpace(message), MaxBodyRunes)
	if level != "warning" {
		level = "info"
	}
	if ttl <= 0 {
		ttl = DefaultTTL
	}
	if ttl < MinTTL {
		ttl = MinTTL
	}
	if ttl > MaxTTL {
		ttl = MaxTTL
	}

	s.mu.Lock()
	nowTime := s.now()
	nowMs := nowTime.UnixMilli()
	s.pruneExpiredLocked(nowMs)

	prevNextID := s.nextID
	prevNotices := append([]Notice(nil), s.notices...)

	item := Notice{
		ID:        s.nextID,
		Title:     title,
		Message:   message,
		Level:     level,
		CreatedAt: nowMs,
		ExpiresAt: nowTime.Add(ttl).UnixMilli(),
	}
	s.nextID++
	s.notices = append(s.notices, item)
	if len(s.notices) > MaxNotices {
		s.notices = s.notices[len(s.notices)-MaxNotices:]
	}
	err := s.persistLocked()
	if err != nil {
		s.nextID = prevNextID
		s.notices = prevNotices
	}
	s.mu.Unlock()
	return item, err
}

func (s *Store) ListSince(sinceID uint64) []Notice {
	nowMs := s.now().UnixMilli()
	s.mu.RLock()
	out := make([]Notice, 0, len(s.notices))
	for _, n := range s.notices {
		if n.ExpiresAt <= nowMs {
			continue
		}
		if n.ID > sinceID {
			out = append(out, n)
		}
	}
	s.mu.RUnlock()
	return out
}

func (s *Store) Delete(id uint64) (bool, error) {
	s.mu.Lock()
	s.pruneExpiredLocked(s.now().UnixMilli())
	removed := false
	if id == 0 {
		removed = len(s.notices) > 0
		s.notices = s.notices[:0]
	} else {
		kept := s.notices[:0]
		for _, n := range s.notices {
			if n.ID == id {
				removed = true
				continue
			}
			kept = append(kept, n)
		}
		s.notices = kept
	}
	err := s.persistLocked()
	s.mu.Unlock()
	return removed, err
}

func (s *Store) pruneExpiredLocked(nowMs int64) {
	if len(s.notices) == 0 {
		return
	}
	kept := s.notices[:0]
	for _, n := range s.notices {
		if n.ExpiresAt > nowMs {
			kept = append(kept, n)
		}
	}
	s.notices = kept
}

func (s *Store) persistLocked() error {
	if s.filePath == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(s.filePath), 0o755); err != nil {
		return err
	}
	payload, err := json.Marshal(persistedState{
		NextID:  s.nextID,
		Notices: s.notices,
	})
	if err != nil {
		return err
	}
	tmpPath := s.filePath + ".tmp"
	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(payload); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmpPath, s.filePath)
}

func trimRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}
