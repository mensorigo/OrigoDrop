package handler

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"errors"
	"strings"
	"testing"
	"time"

	"origodrop/server/internal/config"
)

type errReader struct{}

func (errReader) Read([]byte) (int, error) {
	return 0, errors.New("rng failure")
}

func TestBuildICEServersWithDynamicTURN(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	servers := buildICEServers(
		[]string{"stun:stun.miwifi.com:3478", "stun:stun.cloudflare.com:3478"},
		config.TURNConfig{
			URLs:   []string{"turn:turn.example.com:3478", "turns:turn.example.com:443?transport=tcp"},
			Secret: "super-secret-turn-key",
			TTL:    10 * time.Minute,
		},
		now,
		rand.Reader,
	)

	if len(servers) != 3 {
		t.Fatalf("expected 2 STUN + 1 TURN server, got %d", len(servers))
	}
	turn := servers[2]
	if len(turn.URLs) != 2 || !strings.HasPrefix(turn.Username, "1700000600:") {
		t.Fatalf("unexpected TURN server entry: %+v", turn)
	}
	mac := hmac.New(sha1.New, []byte("super-secret-turn-key"))
	_, _ = mac.Write([]byte(turn.Username))
	expectedCred := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	if turn.Credential != expectedCred {
		t.Fatalf("TURN HMAC credential mismatch: got %s want %s", turn.Credential, expectedCred)
	}
}

func TestBuildICEServersDefaultTTLAndRNGFailure(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	servers := buildICEServers(
		[]string{"stun:stun.cloudflare.com:3478"},
		config.TURNConfig{
			URLs:   []string{"turn:turn.example.com:3478"},
			Secret: "super-secret-turn-key",
			TTL:    0,
		},
		now,
		rand.Reader,
	)
	if len(servers) != 2 || !strings.HasPrefix(servers[1].Username, "1700021600:") {
		t.Fatalf("expected 6h default TTL expiry 1700021600, got %+v", servers)
	}

	failedRng := buildICEServers(
		[]string{"stun:stun.cloudflare.com:3478"},
		config.TURNConfig{
			URLs:   []string{"turn:turn.example.com:3478"},
			Secret: "super-secret-turn-key",
		},
		now,
		errReader{},
	)
	if len(failedRng) != 1 {
		t.Fatalf("expected dynamic TURN skipped on RNG failure, got %d servers", len(failedRng))
	}
}

func TestBuildICEServersValidationAndFallbacks(t *testing.T) {
	noTurn := buildICEServers([]string{"stun:stun.cloudflare.com:3478"}, config.TURNConfig{}, time.Now(), rand.Reader)
	if len(noTurn) != 1 {
		t.Fatalf("expected only STUN when TURN not configured, got %d", len(noTurn))
	}

	missingCreds := buildICEServers(
		[]string{"stun:stun.cloudflare.com:3478"},
		config.TURNConfig{URLs: []string{"turn:turn.example.com:3478"}},
		time.Now(),
		rand.Reader,
	)
	if len(missingCreds) != 1 {
		t.Fatalf("expected TURN without credentials skipped, got %d", len(missingCreds))
	}

	missingPass := buildICEServers(
		[]string{"stun:stun.cloudflare.com:3478"},
		config.TURNConfig{
			URLs:     []string{"turn:turn.example.com:3478"},
			Username: "u1",
			Password: "",
		},
		time.Now(),
		rand.Reader,
	)
	if len(missingPass) != 1 {
		t.Fatalf("expected static TURN without password skipped, got %d", len(missingPass))
	}

	filtered := buildICEServers(
		[]string{"http://bad.example", "stuns:stun.example.com:5349"},
		config.TURNConfig{
			URLs:     []string{"https://bad.example", "turns:turn.example.com:443"},
			Username: "u1",
			Password: "p1",
		},
		time.Now(),
		rand.Reader,
	)
	if len(filtered) != 2 || filtered[0].URLs[0] != "stuns:stun.example.com:5349" || len(filtered[1].URLs) != 1 || filtered[1].URLs[0] != "turns:turn.example.com:443" {
		t.Fatalf("unexpected filtered ICE servers: %+v", filtered)
	}

	warnings := ValidateICEConfig(
		[]string{"http://bad.example"},
		config.TURNConfig{
			URLs:     []string{"ftp://bad.example", "turn:turn.example.com:3478"},
			Username: "u1",
		},
	)
	if len(warnings) != 3 {
		t.Fatalf("expected 3 config warnings, got %d: %v", len(warnings), warnings)
	}

	staticWarnings := ValidateICEConfig(
		[]string{"stun:stun.cloudflare.com:3478"},
		config.TURNConfig{
			URLs:     []string{"turn:turn.example.com:3478"},
			Username: "u1",
			Password: "p1",
		},
	)
	if len(staticWarnings) != 1 || !strings.Contains(staticWarnings[0], "static TURN_USERNAME/TURN_PASSWORD") {
		t.Fatalf("expected static TURN warning, got %v", staticWarnings)
	}
}
