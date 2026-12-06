package room

import (
	"context"
	"io"
	"testing"
	"time"

	"origodrop/server/internal/config"
	"origodrop/server/internal/errs"
	"origodrop/server/internal/logger"
)

type mockConn struct {
	closed bool
	code   int
	reason string
}

func (m *mockConn) SendText(_ context.Context, _ []byte) error   { return nil }
func (m *mockConn) SendBinary(_ context.Context, _ []byte) error { return nil }
func (m *mockConn) Close(code int, reason string) error {
	m.closed = true
	m.code = code
	m.reason = reason
	return nil
}

func newTestManagerWithReconnect(reconnectEnabled bool) *Manager {
	cfg := config.RoomConfig{
		MaxRooms:         100,
		MaxRoomsPerIP:    3,
		WaitPeerTimeout:  10 * time.Minute,
		HeartbeatTimeout: 60 * time.Second,
		MaxTTL:           6 * time.Hour,
		ReconnectEnabled: reconnectEnabled,
		GracePeriod:      20 * time.Second,
		MaxMACFailures:   5,
		BlacklistTTL:     6 * time.Hour,
	}
	log := logger.NewWithWriter(config.LogConfig{Level: "error"}, io.Discard)
	return NewManager(cfg, 60, log)
}

func newTestManager() *Manager {
	return newTestManagerWithReconnect(false)
}

func TestJoinTwoPeerLockAndBlacklist(t *testing.T) {
	mgr := newTestManager()
	roomID := "0123456789abcdef0123456789abcdef"

	res1, err1 := mgr.Join(roomID, "10.0.0.1", &mockConn{})
	if err1 != nil || res1.PeerCount != 1 {
		t.Fatalf("expected peer 1 join success, got %v", err1)
	}

	res2, err2 := mgr.Join(roomID, "10.0.0.2", &mockConn{})
	if err2 != nil || res2.PeerCount != 2 {
		t.Fatalf("expected peer 2 join success, got %v", err2)
	}

	_, err3 := mgr.Join(roomID, "10.0.0.3", &mockConn{})
	if err3 == nil || err3.Code != errs.ErrRoomFull {
		t.Fatalf("expected ERR_ROOM_FULL for 3rd peer, got %v", err3)
	}

	mgr.Leave(roomID, res1.Peer.Slot, res1.Peer.ID, true)
	mgr.Leave(roomID, res2.Peer.Slot, res2.Peer.ID, true)
	mgr.GC(time.Now().Add(25 * time.Second))

	if !mgr.IsBlacklisted(roomID) {
		t.Fatalf("expected room to be blacklisted after ready session closes")
	}

	_, err4 := mgr.Join(roomID, "10.0.0.1", &mockConn{})
	if err4 == nil || err4.Code != errs.ErrRoomBlacklisted {
		t.Fatalf("expected ERR_ROOM_BLACKLISTED, got %v", err4)
	}
}

func TestMaxRoomsPerIP(t *testing.T) {
	mgr := newTestManager()
	prefix := "2001:db8:1:2::/64"

	for i := 0; i < 3; i++ {
		id := "0123456789abcdef0123456789abcde" + string(rune('0'+i))
		if _, err := mgr.Join(id, prefix, &mockConn{}); err != nil {
			t.Fatalf("expected room %d join success, got %v", i, err)
		}
	}

	_, err := mgr.Join("0123456789abcdef0123456789abcdef", prefix, &mockConn{})
	if err == nil || err.Code != errs.ErrMaxRoomsPerIP {
		t.Fatalf("expected ERR_MAX_ROOMS_PER_IP, got %v", err)
	}
}

func TestLeaveDissolvesPairedRoomImmediately(t *testing.T) {
	mgr := newTestManager()
	roomID := "fedcba9876543210fedcba9876543210"

	res1, _ := mgr.Join(roomID, "10.0.0.1", &mockConn{})
	res2, _ := mgr.Join(roomID, "10.0.0.2", &mockConn{})

	leaveRes := mgr.Leave(roomID, res2.Peer.Slot, res2.Peer.ID, true)
	if !leaveRes.Dissolved || leaveRes.Remaining == nil || leaveRes.Remaining.ID != res1.Peer.ID {
		t.Fatalf("expected immediate dissolve notifying remaining peer, got %+v", leaveRes)
	}

	if mgr.ActiveRoomCount() != 0 {
		t.Fatalf("expected dissolved room count 0, got %d", mgr.ActiveRoomCount())
	}

	if !mgr.IsBlacklisted(roomID) {
		t.Fatalf("expected dissolved paired room to be blacklisted immediately")
	}

	_, rejoinErr := mgr.Join(roomID, "10.0.0.2", &mockConn{})
	if rejoinErr == nil || rejoinErr.Code != errs.ErrRoomBlacklisted {
		t.Fatalf("expected ERR_ROOM_BLACKLISTED on rejoin attempt, got %v", rejoinErr)
	}
}

func TestGCHeartbeatTimeoutDestroysPairedRoom(t *testing.T) {
	mgr := newTestManager()
	roomID := "dddddddddddddddddddddddddddddddd"

	c1 := &mockConn{}
	c2 := &mockConn{}
	res1, _ := mgr.Join(roomID, "10.0.0.1", c1)
	res2, _ := mgr.Join(roomID, "10.0.0.2", c2)

	rm := mgr.rooms[roomID]
	rm.Mu.Lock()
	res1.Peer.LastPong = time.Now().Add(-90 * time.Second)
	res2.Peer.LastPong = time.Now()
	rm.Mu.Unlock()

	mgr.GC(time.Now())

	if !c1.closed || !c2.closed {
		t.Fatalf("expected both peers closed on heartbeat timeout, got c1=%v c2=%v", c1.closed, c2.closed)
	}
	if c2.code != 4025 || c2.reason != "ERR_CONN_INTERRUPTED" {
		t.Fatalf("expected surviving peer closed with 4025/ERR_CONN_INTERRUPTED, got %d/%s", c2.code, c2.reason)
	}
	if mgr.ActiveRoomCount() != 0 {
		t.Fatalf("expected room destroyed after heartbeat timeout, got %d", mgr.ActiveRoomCount())
	}
}

func TestMACFailureDestroysRoom(t *testing.T) {
	mgr := newTestManager()
	roomID := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

	res1, _ := mgr.Join(roomID, "10.0.0.1", &mockConn{})
	for i := 0; i < 5; i++ {
		c := &mockConn{}
		_, _ = mgr.Join(roomID, "10.0.0.2", c)
		destroyed, kicked := mgr.ReportMACFailure(roomID, res1.Peer.Slot, res1.Peer.ID)
		if kicked == nil {
			t.Fatalf("expected peer to be kicked on failure %d", i)
		}
		if i < 4 && destroyed {
			t.Fatalf("room destroyed too early at %d", i)
		}
		if i == 4 && !destroyed {
			t.Fatalf("expected room destroyed on 5th MAC failure")
		}
	}
}

func TestMarkVerifyReadyBarrier(t *testing.T) {
	mgr := newTestManager()
	roomID := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

	res1, _ := mgr.Join(roomID, "10.0.0.1", &mockConn{})
	res2, _ := mgr.Join(roomID, "10.0.0.2", &mockConn{})

	if peers := mgr.MarkVerifyReady(roomID, res1.Peer.Slot, res1.Peer.ID); peers != nil {
		t.Fatalf("expected nil before second peer is ready")
	}

	if peers := mgr.MarkVerifyReady(roomID, res2.Peer.Slot, res2.Peer.ID); len(peers) != 2 {
		t.Fatalf("expected 2 peers released when both ready, got %d", len(peers))
	}

	if peers := mgr.MarkVerifyReady(roomID, res1.Peer.Slot, res1.Peer.ID); peers != nil {
		t.Fatalf("expected barrier to reset after releasing both peers")
	}
}

func TestDissolveNotifiesOtherPeer(t *testing.T) {
	mgr := newTestManager()
	roomID := "cccccccccccccccccccccccccccccccc"

	res1, _ := mgr.Join(roomID, "10.0.0.1", &mockConn{})
	res2, _ := mgr.Join(roomID, "10.0.0.2", &mockConn{})

	other := mgr.Dissolve(roomID, res1.Peer.Slot, res1.Peer.ID)
	if other == nil || other.ID != res2.Peer.ID {
		t.Fatalf("expected peer 2 returned on dissolve, got %v", other)
	}
	if mgr.ActiveRoomCount() != 0 {
		t.Fatalf("expected 0 active rooms after dissolve, got %d", mgr.ActiveRoomCount())
	}
	if !mgr.IsBlacklisted(roomID) {
		t.Fatalf("expected dissolved room to be blacklisted")
	}
}

func TestReconnectReserveClaimAndGraceExpiry(t *testing.T) {
	mgr := newTestManagerWithReconnect(true)
	roomID := "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

	c1 := &mockConn{}
	c2 := &mockConn{}
	res1, _ := mgr.Join(roomID, "10.0.0.1", c1)
	res2, _ := mgr.Join(roomID, "10.0.0.2", c2)

	if res2.Peer.ResumeToken == "" {
		t.Fatal("expected resume token when reconnect is enabled")
	}

	leaveRes := mgr.Leave(roomID, res2.Peer.Slot, res2.Peer.ID, false)
	if !leaveRes.Reconnecting || leaveRes.Dissolved || leaveRes.Remaining == nil || leaveRes.Remaining.ID != res1.Peer.ID {
		t.Fatalf("expected reconnecting state on unexpected disconnect, got %+v", leaveRes)
	}
	if mgr.ActiveRoomCount() != 1 {
		t.Fatalf("expected room kept alive during grace period, got %d", mgr.ActiveRoomCount())
	}

	if _, fullErr := mgr.Join(roomID, "10.0.0.3", &mockConn{}); fullErr == nil || fullErr.Code != errs.ErrRoomFull {
		t.Fatalf("expected reserved slot to block 3rd peer, got %v", fullErr)
	}

	c2New := &mockConn{}
	rejoined, err := mgr.JoinWithResume(roomID, "10.0.0.2", c2New, res2.Peer.Slot, res2.Peer.ResumeToken)
	if err != nil || !rejoined.Restored || rejoined.Peer.Slot != res2.Peer.Slot || rejoined.PeerCount != 2 {
		t.Fatalf("expected slot restored on valid resume token, got res=%+v err=%v", rejoined, err)
	}

	leaveRes2 := mgr.Leave(roomID, rejoined.Peer.Slot, rejoined.Peer.ID, false)
	if !leaveRes2.Reconnecting {
		t.Fatalf("expected second unexpected disconnect to enter grace period, got %+v", leaveRes2)
	}

	mgr.GC(time.Now().Add(25 * time.Second))
	if !c1.closed || c1.code != 4025 || c1.reason != "ERR_CONN_INTERRUPTED" {
		t.Fatalf("expected surviving peer closed with 4025/ERR_CONN_INTERRUPTED after grace expiry, got closed=%v code=%d reason=%s", c1.closed, c1.code, c1.reason)
	}
	if mgr.ActiveRoomCount() != 0 {
		t.Fatalf("expected room destroyed after grace expiry, got %d", mgr.ActiveRoomCount())
	}
}

func TestReconnectIntentionalLeaveDissolvesImmediately(t *testing.T) {
	mgr := newTestManagerWithReconnect(true)
	roomID := "ffffffffffffffffffffffffffffffff"

	res1, _ := mgr.Join(roomID, "10.0.0.1", &mockConn{})
	res2, _ := mgr.Join(roomID, "10.0.0.2", &mockConn{})

	leaveRes := mgr.Leave(roomID, res2.Peer.Slot, res2.Peer.ID, true)
	if !leaveRes.Dissolved || leaveRes.Reconnecting || leaveRes.Remaining == nil || leaveRes.Remaining.ID != res1.Peer.ID {
		t.Fatalf("expected intentional leave to dissolve immediately even when reconnect enabled, got %+v", leaveRes)
	}
	if mgr.ActiveRoomCount() != 0 {
		t.Fatalf("expected room destroyed on intentional leave, got %d", mgr.ActiveRoomCount())
	}
}

func TestBlacklistTTLStartsFromDestroyTime(t *testing.T) {
	mgr := newTestManager()
	roomID := "1234567890abcdef1234567890abcdef"

	res1, _ := mgr.Join(roomID, "10.0.0.1", &mockConn{})
	_, _ = mgr.Join(roomID, "10.0.0.2", &mockConn{})

	rm := mgr.rooms[roomID]
	rm.Mu.Lock()
	rm.CreatedAt = time.Now().Add(-5*time.Hour - 59*time.Minute)
	rm.Mu.Unlock()

	mgr.Dissolve(roomID, res1.Peer.Slot, res1.Peer.ID)

	if !mgr.IsBlacklisted(roomID) {
		t.Fatalf("expected long-lived room to remain blacklisted for full BlacklistTTL after destroy")
	}

	mgr.mu.RLock()
	exp := mgr.blacklist[roomID]
	mgr.mu.RUnlock()
	if time.Until(exp) < 5*time.Hour+50*time.Minute {
		t.Fatalf("expected blacklist expiration ~6h from destroy, got %v remaining", time.Until(exp))
	}
}

func TestTakeoverBlocksStaleOtherPeerAndClearsVerifyReady(t *testing.T) {
	mgr := newTestManagerWithReconnect(true)
	roomID := "abababababababababababababababab"

	c1 := &mockConn{}
	c2 := &mockConn{}
	res1, err1 := mgr.Join(roomID, "10.0.0.1", c1)
	if err1 != nil {
		t.Fatalf("host join failed: %v", err1)
	}
	res2, err2 := mgr.Join(roomID, "10.0.0.2", c2)
	if err2 != nil {
		t.Fatalf("guest join failed: %v", err2)
	}

	if peers := mgr.MarkVerifyReady(roomID, res1.Peer.Slot, res1.Peer.ID); peers != nil {
		t.Fatalf("expected nil before second peer ready")
	}

	c1New := &mockConn{}
	res1New, errTakeover := mgr.JoinWithResume(roomID, "10.0.0.1", c1New, res1.Peer.Slot, res1.Peer.ResumeToken)
	if errTakeover != nil || !res1New.Restored {
		t.Fatalf("expected stale-slot takeover to succeed, got res=%+v err=%v", res1New, errTakeover)
	}

	if staleOther := mgr.OtherPeer(roomID, res1.Peer.Slot, res1.Peer.ID); staleOther != nil {
		t.Fatalf("expected evicted peer OtherPeer to return nil, got %+v", staleOther)
	}
	if activeOther := mgr.OtherPeer(roomID, res1New.Peer.Slot, res1New.Peer.ID); activeOther == nil || activeOther.ID != res2.Peer.ID {
		t.Fatalf("expected active peer OtherPeer to return guest, got %+v", activeOther)
	}

	if peers := mgr.MarkVerifyReady(roomID, res2.Peer.Slot, res2.Peer.ID); peers != nil {
		t.Fatalf("expected VerifyReady for replaced slot to be cleared, but barrier released %d peers", len(peers))
	}
}
