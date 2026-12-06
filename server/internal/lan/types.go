package lan

import "context"

type PeerConn interface {
	SendText(ctx context.Context, data []byte) error
	Close(code int, reason string) error
}

type PeerInfo struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Device string `json:"device"`
	OS     string `json:"os"`
	Pub    string `json:"pub"`
}

type StatusResponse struct {
	Enabled           bool  `json:"enabled"`
	InviteTimeoutMs   int64 `json:"inviteTimeoutMs"`
	InviteCooldownMs  int64 `json:"inviteCooldownMs"`
	DeclineCooldownMs int64 `json:"declineCooldownMs"`
}

type Envelope struct {
	V          int        `json:"v"`
	Type       string     `json:"type"`
	Self       *PeerInfo  `json:"self,omitempty"`
	Peers      []PeerInfo `json:"peers,omitempty"`
	Peer       *PeerInfo  `json:"peer,omitempty"`
	PeerID     string     `json:"peerId,omitempty"`
	TargetID   string     `json:"targetId,omitempty"`
	FromID     string     `json:"fromId,omitempty"`
	FromName   string     `json:"fromName,omitempty"`
	FromDevice string     `json:"fromDevice,omitempty"`
	FromOS     string     `json:"fromOs,omitempty"`
	Device     string     `json:"device,omitempty"`
	OS         string     `json:"os,omitempty"`
	Pub        string     `json:"pub,omitempty"`
	InviteID   string     `json:"inviteId,omitempty"`
	Ciphertext string     `json:"ciphertext,omitempty"`
	IV         string     `json:"iv,omitempty"`
	Reason     string     `json:"reason,omitempty"`
}
