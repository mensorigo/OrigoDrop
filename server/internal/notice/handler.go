package notice

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const MinAdminTokenLength = 16

type listResponse struct {
	V       int      `json:"v"`
	Notices []Notice `json:"notices"`
}

type createRequest struct {
	Title      string `json:"title"`
	Message    string `json:"message"`
	Level      string `json:"level"`
	TTLSeconds int64  `json:"ttlSeconds"`
}

func NewPublicHandler(store *Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var since uint64
		if raw := strings.TrimSpace(r.URL.Query().Get("since")); raw != "" {
			if parsed, err := strconv.ParseUint(raw, 10, 64); err == nil {
				since = parsed
			}
		}
		writeJSON(w, http.StatusOK, listResponse{
			V:       1,
			Notices: store.ListSince(since),
		})
	}
}

func NewAdminHandler(store *Store, adminToken string) http.HandlerFunc {
	trimmed := strings.TrimSpace(adminToken)
	enabled := len(trimmed) >= MinAdminTokenLength
	expectedHash := sha256.Sum256([]byte(trimmed))

	return func(w http.ResponseWriter, r *http.Request) {
		if !enabled {
			http.NotFound(w, r)
			return
		}
		if !authorized(r.Header.Get("Authorization"), expectedHash) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.Method {
		case http.MethodPost:
			_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(10 * time.Second))
			var req createRequest
			dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8*1024))
			if err := dec.Decode(&req); err != nil {
				http.Error(w, "invalid json", http.StatusBadRequest)
				return
			}
			if strings.TrimSpace(req.Message) == "" && strings.TrimSpace(req.Title) == "" {
				http.Error(w, "title or message required", http.StatusBadRequest)
				return
			}
			var ttl time.Duration
			if req.TTLSeconds > 0 {
				ttl = time.Duration(req.TTLSeconds) * time.Second
			}
			created, err := store.Add(req.Title, req.Message, req.Level, ttl)
			if err != nil {
				http.Error(w, "failed to save notice", http.StatusInternalServerError)
				return
			}
			writeJSON(w, http.StatusCreated, created)
		case http.MethodDelete:
			var id uint64
			if raw := strings.TrimSpace(r.URL.Query().Get("id")); raw != "" {
				parsed, err := strconv.ParseUint(raw, 10, 64)
				if err != nil {
					http.Error(w, "invalid id", http.StatusBadRequest)
					return
				}
				id = parsed
			}
			removed, err := store.Delete(id)
			if err != nil {
				http.Error(w, "failed to delete notice", http.StatusInternalServerError)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"removed": removed})
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
	}
}

func authorized(header string, expectedHash [32]byte) bool {
	const prefix = "Bearer "
	if !strings.HasPrefix(header, prefix) {
		return false
	}
	providedHash := sha256.Sum256([]byte(strings.TrimSpace(header[len(prefix):])))
	return subtle.ConstantTimeCompare(providedHash[:], expectedHash[:]) == 1
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
