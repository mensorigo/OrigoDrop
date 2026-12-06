package handler

import (
	"encoding/json"
	"net/http"
	"time"

	"origodrop/server/internal/errs"
	"origodrop/server/internal/room"
	"origodrop/server/internal/stats"
)

type StatsResponse struct {
	V           int    `json:"v"`
	Visits      uint64 `json:"visits"`
	Transfers   uint64 `json:"transfers"`
	TotalBytes  uint64 `json:"totalBytes"`
	ActiveRooms int    `json:"activeRooms"`
}

type transferStatRequest struct {
	Bytes uint64 `json:"bytes"`
}

func writeStatsJSON(w http.ResponseWriter, snap stats.Snapshot) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(StatsResponse{
		V:           1,
		Visits:      snap.Visits,
		Transfers:   snap.Transfers,
		TotalBytes:  snap.TotalBytes,
		ActiveRooms: snap.ActiveRooms,
	})
}

func GetStats(store *stats.Store, rooms *room.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			errs.WriteHTTP(w, errs.MethodNotAllowed)
			return
		}
		writeStatsJSON(w, store.Snapshot(rooms.ActiveRoomCount()))
	}
}

func RecordVisitStat(store *stats.Store, rooms *room.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			errs.WriteHTTP(w, errs.MethodNotAllowed)
			return
		}
		store.RecordVisit()
		writeStatsJSON(w, store.Snapshot(rooms.ActiveRoomCount()))
	}
}

func RecordTransferStat(store *stats.Store, rooms *room.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			errs.WriteHTTP(w, errs.MethodNotAllowed)
			return
		}
		_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(10 * time.Second))
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		var req transferStatRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			errs.WriteHTTP(w, errs.BadRequest)
			return
		}
		if !store.RecordTransfer(req.Bytes) {
			errs.WriteHTTP(w, errs.BadRequest)
			return
		}
		writeStatsJSON(w, store.Snapshot(rooms.ActiveRoomCount()))
	}
}
