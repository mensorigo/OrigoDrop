package ws

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"origodrop/server/internal/config"
	"origodrop/server/internal/errs"
	"origodrop/server/internal/logger"
	"origodrop/server/internal/middleware"
	"origodrop/server/internal/room"
)

func newTestWSServer(t *testing.T, relayQuotaBytes int64) (*httptest.Server, *room.Manager) {
	t.Helper()
	cfg := config.Config{
		Server: config.ServerConfig{
			AllowedOrigins: []string{"https://drop.example.com"},
		},
		Room: config.RoomConfig{
			MaxRooms:         100,
			MaxRoomsPerIP:    10,
			WaitPeerTimeout:  10 * time.Minute,
			HeartbeatTimeout: 60 * time.Second,
			MaxTTL:           6 * time.Hour,
			ReconnectEnabled: false,
			GracePeriod:      20 * time.Second,
			MaxMACFailures:   5,
			BlacklistTTL:     6 * time.Hour,
		},
		Relay: config.RelayConfig{
			Enabled:          true,
			MaxFrameBytes:    256 * 1024,
			RoomRateBytesSec: 10 * 1024 * 1024,
			RoomMaxFramesSec: 60,
			RoomQuotaBytes:   relayQuotaBytes,
			IPDailyBytes:     10 * 1024 * 1024,
			GlobalDailyBytes: 50 * 1024 * 1024,
			WriteTimeout:     2 * time.Second,
		},
	}
	log := logger.NewWithWriter(config.LogConfig{Level: "error"}, io.Discard)
	mgr := room.NewManager(cfg.Room, cfg.Relay.RoomMaxFramesSec, log)
	budget := NewRelayBudget(cfg.Relay.IPDailyBytes, cfg.Relay.GlobalDailyBytes)
	extractor := middleware.NewClientIPExtractor(nil)
	h := NewHandler(mgr, budget, extractor, cfg, log)

	mux := http.NewServeMux()
	mux.Handle("GET /ws/room/{roomId}", h)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, mgr
}

func dialRoom(t *testing.T, srv *httptest.Server, roomID, origin string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws/room/" + roomID
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	hdr := http.Header{}
	if origin != "" {
		hdr.Set("Origin", origin)
	}
	return websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: hdr})
}

func readEnvelope(t *testing.T, conn *websocket.Conn) room.Envelope {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	msgType, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("read envelope failed: %v", err)
	}
	if msgType != websocket.MessageText {
		t.Fatalf("expected text frame, got %v", msgType)
	}
	var env room.Envelope
	if err := json.Unmarshal(data, &env); err != nil {
		t.Fatalf("unmarshal envelope failed: %v", err)
	}
	return env
}

func writeEnvelope(t *testing.T, conn *websocket.Conn, env room.Envelope) {
	t.Helper()
	b, err := json.Marshal(env)
	if err != nil {
		t.Fatalf("marshal envelope failed: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := conn.Write(ctx, websocket.MessageText, b); err != nil {
		t.Fatalf("write envelope failed: %v", err)
	}
}

func TestHandlerRejectsDisallowedOrigin(t *testing.T) {
	srv, _ := newTestWSServer(t, 1024*1024)
	_, resp, err := dialRoom(t, srv, "0123456789abcdef0123456789abcdef", "https://evil.example.com")
	if err == nil {
		t.Fatal("expected dial with disallowed origin to fail")
	}
	if resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 Forbidden, got %v", resp)
	}
}

func TestHandlerTwoPeerSignalingAndLeaveDissolve(t *testing.T) {
	srv, _ := newTestWSServer(t, 1024*1024)
	roomID := "11111111111111111111111111111111"

	c1, _, err := dialRoom(t, srv, roomID, "https://drop.example.com")
	if err != nil {
		t.Fatalf("host dial failed: %v", err)
	}
	defer func() { _ = c1.CloseNow() }()

	if env := readEnvelope(t, c1); env.Type != "joined" || env.Role != "host" || env.PeerCount != 1 {
		t.Fatalf("unexpected host joined envelope: %+v", env)
	}

	c2, _, err := dialRoom(t, srv, roomID, "https://drop.example.com")
	if err != nil {
		t.Fatalf("guest dial failed: %v", err)
	}
	defer func() { _ = c2.CloseNow() }()

	if env := readEnvelope(t, c2); env.Type != "joined" || env.Role != "guest" || env.PeerCount != 2 {
		t.Fatalf("unexpected guest joined envelope: %+v", env)
	}
	if env := readEnvelope(t, c1); env.Type != "peer_joined" || env.PeerCount != 2 {
		t.Fatalf("unexpected peer_joined envelope: %+v", env)
	}

	writeEnvelope(t, c1, room.Envelope{V: 1, Type: "ecdh_pub", Pub: "PUB_HOST", Proto: 1})
	forwarded := readEnvelope(t, c2)
	if forwarded.Type != "ecdh_pub" || forwarded.Pub != "PUB_HOST" || forwarded.Proto != 1 {
		t.Fatalf("unexpected forwarded ecdh_pub: %+v", forwarded)
	}

	writeEnvelope(t, c2, room.Envelope{V: 1, Type: "leave_room"})
	dissolved := readEnvelope(t, c1)
	if dissolved.Type != "room_dissolved" {
		t.Fatalf("expected room_dissolved on peer leave, got %+v", dissolved)
	}
}

func TestHandlerBinaryRelayQuotaExceeded(t *testing.T) {
	srv, _ := newTestWSServer(t, 100)
	roomID := "22222222222222222222222222222222"

	c1, _, err := dialRoom(t, srv, roomID, "https://drop.example.com")
	if err != nil {
		t.Fatalf("host dial failed: %v", err)
	}
	defer func() { _ = c1.CloseNow() }()
	_ = readEnvelope(t, c1)

	c2, _, err := dialRoom(t, srv, roomID, "https://drop.example.com")
	if err != nil {
		t.Fatalf("guest dial failed: %v", err)
	}
	defer func() { _ = c2.CloseNow() }()
	_ = readEnvelope(t, c2)
	_ = readEnvelope(t, c1)

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	payload := make([]byte, 60)
	if err := c1.Write(ctx, websocket.MessageBinary, payload); err != nil {
		t.Fatalf("first binary write failed: %v", err)
	}
	msgType, got, err := c2.Read(ctx)
	if err != nil || msgType != websocket.MessageBinary || len(got) != 60 {
		t.Fatalf("expected 60B binary relay to guest, got type=%v len=%d err=%v", msgType, len(got), err)
	}

	if err := c1.Write(ctx, websocket.MessageBinary, payload); err != nil {
		t.Fatalf("second binary write failed: %v", err)
	}
	errEnv := readEnvelope(t, c1)
	if errEnv.Type != "error" || errEnv.Code != errs.ErrQuotaExceeded {
		t.Fatalf("expected ERR_QUOTA_EXCEEDED on second frame, got %+v", errEnv)
	}
}

func TestHandlerMACFailKicksPeer(t *testing.T) {
	srv, _ := newTestWSServer(t, 1024*1024)
	roomID := "33333333333333333333333333333333"

	c1, _, err := dialRoom(t, srv, roomID, "https://drop.example.com")
	if err != nil {
		t.Fatalf("host dial failed: %v", err)
	}
	defer func() { _ = c1.CloseNow() }()
	_ = readEnvelope(t, c1)

	c2, _, err := dialRoom(t, srv, roomID, "https://drop.example.com")
	if err != nil {
		t.Fatalf("guest dial failed: %v", err)
	}
	defer func() { _ = c2.CloseNow() }()
	_ = readEnvelope(t, c2)
	_ = readEnvelope(t, c1)

	writeEnvelope(t, c1, room.Envelope{V: 1, Type: "mac_fail"})
	kicked := readEnvelope(t, c2)
	if kicked.Type != "error" || kicked.Code != errs.ErrKicked {
		t.Fatalf("expected ERR_KICKED for guest, got %+v", kicked)
	}
}

func TestHandlerResumeViaFirstFrameAuth(t *testing.T) {
	cfg := config.Config{
		Server: config.ServerConfig{
			AllowedOrigins: []string{"https://drop.example.com"},
		},
		Room: config.RoomConfig{
			MaxRooms:         100,
			MaxRoomsPerIP:    10,
			WaitPeerTimeout:  10 * time.Minute,
			HeartbeatTimeout: 60 * time.Second,
			MaxTTL:           6 * time.Hour,
			ReconnectEnabled: true,
			GracePeriod:      20 * time.Second,
			MaxMACFailures:   5,
			BlacklistTTL:     6 * time.Hour,
		},
		Relay: config.RelayConfig{
			Enabled:          true,
			MaxFrameBytes:    256 * 1024,
			RoomRateBytesSec: 10 * 1024 * 1024,
			RoomMaxFramesSec: 60,
			RoomQuotaBytes:   1024 * 1024,
			IPDailyBytes:     10 * 1024 * 1024,
			GlobalDailyBytes: 50 * 1024 * 1024,
			WriteTimeout:     2 * time.Second,
		},
	}
	log := logger.NewWithWriter(config.LogConfig{Level: "error"}, io.Discard)
	mgr := room.NewManager(cfg.Room, cfg.Relay.RoomMaxFramesSec, log)
	budget := NewRelayBudget(cfg.Relay.IPDailyBytes, cfg.Relay.GlobalDailyBytes)
	extractor := middleware.NewClientIPExtractor(nil)
	h := NewHandler(mgr, budget, extractor, cfg, log)
	mux := http.NewServeMux()
	mux.Handle("GET /ws/room/{roomId}", h)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	roomID := "44444444444444444444444444444444"
	c1, _, err := dialRoom(t, srv, roomID, "https://drop.example.com")
	if err != nil {
		t.Fatalf("host dial failed: %v", err)
	}
	defer func() { _ = c1.CloseNow() }()
	hostJoined := readEnvelope(t, c1)
	if hostJoined.Type != "joined" || hostJoined.ResumeToken == "" {
		t.Fatalf("expected host joined with resume token, got %+v", hostJoined)
	}

	c2, _, err := dialRoom(t, srv, roomID, "https://drop.example.com")
	if err != nil {
		t.Fatalf("guest dial failed: %v", err)
	}
	defer func() { _ = c2.CloseNow() }()
	_ = readEnvelope(t, c2)
	_ = readEnvelope(t, c1)

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws/room/" + roomID + "?resume=1"
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	hdr := http.Header{}
	hdr.Set("Origin", "https://drop.example.com")
	c1Resume, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: hdr})
	if err != nil {
		t.Fatalf("resume dial failed: %v", err)
	}
	defer func() { _ = c1Resume.CloseNow() }()

	writeEnvelope(t, c1Resume, room.Envelope{
		V:           1,
		Type:        "resume",
		Slot:        hostJoined.Role,
		ResumeToken: hostJoined.ResumeToken,
	})
	resumedJoined := readEnvelope(t, c1Resume)
	if resumedJoined.Type != "joined" || !resumedJoined.Restored || resumedJoined.Role != "host" || resumedJoined.PeerCount != 2 {
		t.Fatalf("expected restored host joined envelope, got %+v", resumedJoined)
	}
}
