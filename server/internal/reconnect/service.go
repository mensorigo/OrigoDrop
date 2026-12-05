package reconnect

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"sync"
	"time"
)

type Service interface {
	Enabled() bool
	GracePeriod() time.Duration
	NewToken() string
	Reserve(roomID, slot, token string, now time.Time) (time.Time, bool)
	Claim(roomID, slot, token string, now time.Time) bool
	ActiveSlots(roomID string, now time.Time) map[string]bool
	HasActive(roomID string, now time.Time) bool
	Expire(now time.Time) []string
	ClearRoom(roomID string)
}

func NewService(enabled bool, gracePeriod time.Duration) Service {
	if !enabled || gracePeriod <= 0 {
		return noopService{}
	}
	return &memoryService{
		gracePeriod: gracePeriod,
		rooms:       make(map[string]map[string]reservation),
	}
}

type noopService struct{}

func (noopService) Enabled() bool                                         { return false }
func (noopService) GracePeriod() time.Duration                            { return 0 }
func (noopService) NewToken() string                                      { return "" }
func (noopService) Reserve(string, string, string, time.Time) (time.Time, bool) { return time.Time{}, false }
func (noopService) Claim(string, string, string, time.Time) bool          { return false }
func (noopService) ActiveSlots(string, time.Time) map[string]bool         { return nil }
func (noopService) HasActive(string, time.Time) bool                      { return false }
func (noopService) Expire(time.Time) []string                             { return nil }
func (noopService) ClearRoom(string)                                      {}

type reservation struct {
	token     string
	expiresAt time.Time
}

type memoryService struct {
	mu          sync.Mutex
	gracePeriod time.Duration
	rooms       map[string]map[string]reservation
}

func (s *memoryService) Enabled() bool {
	return true
}

func (s *memoryService) GracePeriod() time.Duration {
	return s.gracePeriod
}

func (s *memoryService) NewToken() string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func (s *memoryService) Reserve(roomID, slot, token string, now time.Time) (time.Time, bool) {
	if roomID == "" || slot == "" || token == "" {
		return time.Time{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	slots, ok := s.rooms[roomID]
	if !ok {
		slots = make(map[string]reservation, 2)
		s.rooms[roomID] = slots
	}
	exp := now.Add(s.gracePeriod)
	slots[slot] = reservation{
		token:     token,
		expiresAt: exp,
	}
	return exp, true
}

func (s *memoryService) Claim(roomID, slot, token string, now time.Time) bool {
	if roomID == "" || slot == "" || token == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	slots, ok := s.rooms[roomID]
	if !ok {
		return false
	}
	res, exists := slots[slot]
	if !exists {
		return false
	}
	if !now.Before(res.expiresAt) {
		delete(slots, slot)
		if len(slots) == 0 {
			delete(s.rooms, roomID)
		}
		return false
	}
	if subtle.ConstantTimeCompare([]byte(res.token), []byte(token)) != 1 {
		return false
	}
	delete(slots, slot)
	if len(slots) == 0 {
		delete(s.rooms, roomID)
	}
	return true
}

func (s *memoryService) ActiveSlots(roomID string, now time.Time) map[string]bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	slots, ok := s.rooms[roomID]
	if !ok {
		return nil
	}
	active := make(map[string]bool, len(slots))
	for slot, res := range slots {
		if now.Before(res.expiresAt) {
			active[slot] = true
		} else {
			delete(slots, slot)
		}
	}
	if len(slots) == 0 {
		delete(s.rooms, roomID)
	}
	return active
}

func (s *memoryService) HasActive(roomID string, now time.Time) bool {
	return len(s.ActiveSlots(roomID, now)) > 0
}

func (s *memoryService) Expire(now time.Time) []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	var expiredRooms []string
	for roomID, slots := range s.rooms {
		roomExpired := false
		for slot, res := range slots {
			if !now.Before(res.expiresAt) {
				delete(slots, slot)
				roomExpired = true
			}
		}
		if len(slots) == 0 {
			delete(s.rooms, roomID)
		}
		if roomExpired {
			expiredRooms = append(expiredRooms, roomID)
		}
	}
	return expiredRooms
}

func (s *memoryService) ClearRoom(roomID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.rooms, roomID)
}
