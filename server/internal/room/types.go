package room

import (
	"context"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"origodrop/server/internal/errs"
)

type PeerConn interface {
	SendText(ctx context.Context, data []byte) error
	SendBinary(ctx context.Context, data []byte) error
	Close(code int, reason string) error
}

type Peer struct {
	ID          string
	Slot        string
	ResumeToken string
	IPPrefix    string
	Conn        PeerConn
	LastPong    time.Time
	JoinedAt    time.Time
	MsgRate     *rate.Limiter
}

type Room struct {
	ID            string
	CreatedAt     time.Time
	CreatorPrefix string
	Peers         map[string]*Peer
	VerifyReady   map[string]bool
	WasReady      bool
	MACFailures   int
	Mu            sync.RWMutex
}

type JoinResult struct {
	RoomID    string
	Peer      *Peer
	PeerCount int
	Restored  bool
}

type LeaveResult struct {
	Remaining    *Peer
	Dissolved    bool
	Reconnecting bool
	GraceMs      int64
}

type Envelope struct {
	V           int       `json:"v"`
	Type        string    `json:"type"`
	Role        string    `json:"role,omitempty"`
	Slot        string    `json:"slot,omitempty"`
	PeerCount   int       `json:"peerCount,omitempty"`
	ResumeToken string    `json:"resumeToken,omitempty"`
	Restored    bool      `json:"restored,omitempty"`
	GraceMs     int64     `json:"graceMs,omitempty"`
	Pub         string    `json:"pub,omitempty"`
	Proto       int       `json:"proto,omitempty"`
	MAC         string    `json:"mac,omitempty"`
	Frame       string    `json:"frame,omitempty"`
	Code        errs.Code `json:"code,omitempty"`
}
