package room

import (
	"time"

	"origodrop/server/internal/errs"
	"origodrop/server/internal/logger"
)

func (m *Manager) ReportMACFailure(roomID, reporterSlot, peerID string) (destroyed bool, kicked *Peer) {
	var toClose []PeerConn
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
		if !hasMatchingPeer(r, reporterSlot, peerID) {
			return
		}
		r.MACFailures++
		for slot, p := range r.Peers {
			if slot != reporterSlot {
				kicked = p
				delete(r.Peers, slot)
				break
			}
		}
		if r.MACFailures >= m.cfg.MaxMACFailures {
			for _, p := range r.Peers {
				toClose = append(toClose, p.Conn)
			}
			m.destroyLocked(r, now)
			destroyed = true
		}
	})
	for _, conn := range toClose {
		_ = conn.Close(errs.Kicked.WSCode, string(errs.Kicked.Code))
	}
	return destroyed, kicked
}

func (m *Manager) KickAndReset(roomID, actorSlot, peerID string) (other *Peer) {
	m.withRoomWrite(roomID, func(r *Room, now time.Time) {
		if !hasMatchingPeer(r, actorSlot, peerID) {
			return
		}
		for slot, p := range r.Peers {
			if slot != actorSlot {
				other = p
				delete(r.Peers, slot)
			}
		}
		r.VerifyReady = make(map[string]bool, 2)
		r.WasReady = false
		m.reconnect.ClearRoom(roomID)
		m.log.Info("room reset by peer", "room", logger.MaskRoomID(roomID), "at", now.Unix())
	})
	return other
}

func (m *Manager) MarkVerifyReady(roomID, slot, peerID string) (peers []*Peer) {
	m.withRoomLock(roomID, func(r *Room, _ time.Time) {
		if !hasMatchingPeer(r, slot, peerID) {
			return
		}
		if r.VerifyReady == nil {
			r.VerifyReady = make(map[string]bool, 2)
		}
		r.VerifyReady[slot] = true
		if len(r.Peers) != 2 || !r.VerifyReady["host"] || !r.VerifyReady["guest"] {
			return
		}
		r.VerifyReady = make(map[string]bool, 2)
		peers = make([]*Peer, 0, 2)
		if host, ok := r.Peers["host"]; ok {
			peers = append(peers, host)
		}
		if guest, ok := r.Peers["guest"]; ok {
			peers = append(peers, guest)
		}
	})
	return peers
}
