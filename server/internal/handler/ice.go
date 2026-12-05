package handler

import (
	"encoding/json"
	"net/http"

	"origodrop/server/internal/errs"
)

type ICEServer struct {
	URLs []string `json:"urls"`
}

type ICEResponse struct {
	V                int         `json:"v"`
	ICEServers       []ICEServer `json:"iceServers"`
	Relay            bool        `json:"relayEnabled"`
	ReconnectEnabled bool        `json:"reconnectEnabled"`
	ReconnectGraceMs int64       `json:"reconnectGraceMs"`
}

func ICE(stunServers []string, relayEnabled bool, reconnectEnabled bool, reconnectGraceMs int64) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			errs.WriteHTTP(w, errs.MethodNotAllowed)
			return
		}
		servers := make([]ICEServer, 0, len(stunServers))
		for _, s := range stunServers {
			servers = append(servers, ICEServer{URLs: []string{s}})
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(ICEResponse{
			V:                1,
			ICEServers:       servers,
			Relay:            relayEnabled,
			ReconnectEnabled: reconnectEnabled,
			ReconnectGraceMs: reconnectGraceMs,
		})
	}
}
