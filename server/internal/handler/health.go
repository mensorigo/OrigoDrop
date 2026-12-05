package handler

import (
	"encoding/json"
	"net/http"
	"sync/atomic"

	"origodrop/server/internal/errs"
	"origodrop/server/internal/room"
)

type HealthResponse struct {
	Status      string `json:"status"`
	ActiveRooms int    `json:"activeRooms"`
}

func Health(rooms *room.Manager, draining *atomic.Bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			errs.WriteHTTP(w, errs.MethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		resp := HealthResponse{
			Status:      "ok",
			ActiveRooms: rooms.ActiveRoomCount(),
		}
		if draining != nil && draining.Load() {
			resp.Status = "draining"
			w.WriteHeader(http.StatusServiceUnavailable)
		}
		_ = json.NewEncoder(w).Encode(resp)
	}
}
