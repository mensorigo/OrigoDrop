package room

import (
	"context"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"livedrop/server/internal/errs"
)

type PeerConn interface {
	SendText(ctx context.Context, data []byte) error
	SendBinary(ctx context.Context, data []byte) error
	Close(code int, reason string) error
}

type Peer struct {
	ID       string
	Slot     string
	IPPrefix string
	Conn     PeerConn
	LastPong time.Time
	JoinedAt time.Time
	MsgRate  *rate.Limiter
}

type Room struct {
	ID            string
	CreatedAt     time.Time
	CreatorPrefix string
	Peers         map[string]*Peer
	GraceSlots    map[string]time.Time
	VerifyReady   map[string]bool
	WasReady      bool
	MACFailures   int
	RelayBytes    int64
	RelayRate     *rate.Limiter
	Mu            sync.RWMutex
}

type JoinResult struct {
	Room      *Room
	Peer      *Peer
	PeerCount int
	Restored  bool
}

type Envelope struct {
	V         int       `json:"v"`
	Type      string    `json:"type"`
	Role      string    `json:"role,omitempty"`
	PeerCount int       `json:"peerCount,omitempty"`
	Pub       string    `json:"pub,omitempty"`
	MAC       string    `json:"mac,omitempty"`
	Frame     string    `json:"frame,omitempty"`
	Code      errs.Code `json:"code,omitempty"`
}
