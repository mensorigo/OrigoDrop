package handler

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"origodrop/server/internal/config"
	"origodrop/server/internal/errs"
)

type ICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

type ICEResponse struct {
	V                 int         `json:"v"`
	ICEServers        []ICEServer `json:"iceServers"`
	Relay             bool        `json:"relayEnabled"`
	ReconnectEnabled  bool        `json:"reconnectEnabled"`
	ReconnectGraceMs  int64       `json:"reconnectGraceMs"`
	ICERestartEnabled bool        `json:"iceRestartEnabled"`
	ManualSASEnabled  bool        `json:"manualSasEnabled"`
}

func hasAnyScheme(raw string, schemes ...string) bool {
	lower := strings.ToLower(strings.TrimSpace(raw))
	for _, s := range schemes {
		if strings.HasPrefix(lower, s) && len(lower) > len(s) {
			return true
		}
	}
	return false
}

func ValidateICEConfig(stunServers []string, turnCfg config.TURNConfig) []string {
	var warnings []string
	for _, s := range stunServers {
		if !hasAnyScheme(s, "stun:", "stuns:") {
			warnings = append(warnings, fmt.Sprintf("invalid STUN URL scheme ignored: %s", s))
		}
	}
	validTurn := 0
	for _, u := range turnCfg.URLs {
		if !hasAnyScheme(u, "turn:", "turns:") {
			warnings = append(warnings, fmt.Sprintf("invalid TURN URL scheme ignored: %s", u))
		} else {
			validTurn++
		}
	}
	if validTurn > 0 && turnCfg.Secret == "" {
		if turnCfg.Username == "" {
			warnings = append(warnings, "TURN_URLS configured without TURN_SECRET or TURN_USERNAME; TURN disabled")
		} else if turnCfg.Password == "" {
			warnings = append(warnings, "TURN_USERNAME configured without TURN_PASSWORD; TURN disabled")
		} else {
			warnings = append(warnings, "static TURN_USERNAME/TURN_PASSWORD is served publicly via /api/ice-servers; use TURN_SECRET HMAC credentials in production")
		}
	} else if validTurn > 0 && len(turnCfg.Secret) < 16 {
		warnings = append(warnings, "TURN_SECRET is shorter than 16 characters; use a high-entropy secret in production")
	}
	return warnings
}

func buildICEServers(stunServers []string, turnCfg config.TURNConfig, now time.Time, rng io.Reader) []ICEServer {
	servers := make([]ICEServer, 0, len(stunServers)+1)
	for _, s := range stunServers {
		trimmed := strings.TrimSpace(s)
		if hasAnyScheme(trimmed, "stun:", "stuns:") {
			servers = append(servers, ICEServer{URLs: []string{trimmed}})
		}
	}
	validTurnURLs := make([]string, 0, len(turnCfg.URLs))
	for _, u := range turnCfg.URLs {
		trimmed := strings.TrimSpace(u)
		if hasAnyScheme(trimmed, "turn:", "turns:") {
			validTurnURLs = append(validTurnURLs, trimmed)
		}
	}
	if len(validTurnURLs) > 0 {
		if turnCfg.Secret != "" {
			ttl := turnCfg.TTL
			if ttl <= 0 {
				ttl = config.DefaultTURNTTL
			}
			nonce := make([]byte, 6)
			if _, err := io.ReadFull(rng, nonce); err == nil {
				username := fmt.Sprintf("%d:%s", now.Add(ttl).Unix(), hex.EncodeToString(nonce))
				mac := hmac.New(sha1.New, []byte(turnCfg.Secret))
				_, _ = mac.Write([]byte(username))
				credential := base64.StdEncoding.EncodeToString(mac.Sum(nil))
				servers = append(servers, ICEServer{
					URLs:       validTurnURLs,
					Username:   username,
					Credential: credential,
				})
			}
		} else if turnCfg.Username != "" && turnCfg.Password != "" {
			servers = append(servers, ICEServer{
				URLs:       validTurnURLs,
				Username:   turnCfg.Username,
				Credential: turnCfg.Password,
			})
		}
	}
	return servers
}

func ICE(
	stunServers []string,
	turnCfg config.TURNConfig,
	relayEnabled bool,
	reconnectEnabled bool,
	reconnectGraceMs int64,
	iceRestartEnabled bool,
	manualSasEnabled bool,
) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			errs.WriteHTTP(w, errs.MethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(ICEResponse{
			V:                 1,
			ICEServers:        buildICEServers(stunServers, turnCfg, time.Now(), rand.Reader),
			Relay:             relayEnabled,
			ReconnectEnabled:  reconnectEnabled,
			ReconnectGraceMs:  reconnectGraceMs,
			ICERestartEnabled: iceRestartEnabled,
			ManualSASEnabled:  manualSasEnabled,
		})
	}
}
