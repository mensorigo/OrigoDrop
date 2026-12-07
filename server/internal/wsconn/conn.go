package wsconn

import (
	"context"
	"encoding/json"
	"sync"
	"time"

	"github.com/coder/websocket"
)

type outboundFrame struct {
	msgType websocket.MessageType
	data    []byte
}

type Conn struct {
	raw          *websocket.Conn
	writeCh      chan outboundFrame
	done         chan struct{}
	loopDone     chan struct{}
	closeOnce    sync.Once
	writeTimeout time.Duration
	closeCode    int
	closeReason  string
	closeNowOnly bool
}

func New(raw *websocket.Conn, queueSize int, writeTimeout time.Duration) *Conn {
	if queueSize <= 0 {
		queueSize = 32
	}
	if writeTimeout <= 0 {
		writeTimeout = 5 * time.Second
	}
	c := &Conn{
		raw:          raw,
		writeCh:      make(chan outboundFrame, queueSize),
		done:         make(chan struct{}),
		loopDone:     make(chan struct{}),
		writeTimeout: writeTimeout,
	}
	go c.writeLoop()
	return c
}

func (c *Conn) Raw() *websocket.Conn {
	return c.raw
}

func (c *Conn) writeLoop() {
	defer close(c.loopDone)
	for {
		select {
		case msg := <-c.writeCh:
			if !c.writeOne(msg, c.writeTimeout) {
				c.signalStop(0, "", true)
				_ = c.raw.CloseNow()
				return
			}
		case <-c.done:
			if !c.closeNowOnly {
				c.drainTextFrames()
				_ = c.raw.Close(websocket.StatusCode(c.closeCode), c.closeReason)
			} else {
				_ = c.raw.CloseNow()
			}
			return
		}
	}
}

func (c *Conn) writeOne(msg outboundFrame, timeout time.Duration) bool {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	return c.raw.Write(ctx, msg.msgType, msg.data) == nil
}

func (c *Conn) drainTextFrames() {
	for i := 0; i < 8; i++ {
		select {
		case msg := <-c.writeCh:
			if msg.msgType == websocket.MessageText {
				if !c.writeOne(msg, 250*time.Millisecond) {
					return
				}
			}
		default:
			return
		}
	}
}

func (c *Conn) signalStop(code int, reason string, closeNowOnly bool) {
	c.closeOnce.Do(func() {
		c.closeCode = code
		c.closeReason = reason
		c.closeNowOnly = closeNowOnly
		close(c.done)
	})
}

func (c *Conn) enqueue(ctx context.Context, msgType websocket.MessageType, data []byte) error {
	select {
	case <-c.done:
		return context.Canceled
	default:
	}
	select {
	case <-c.done:
		return context.Canceled
	case <-ctx.Done():
		return ctx.Err()
	case c.writeCh <- outboundFrame{msgType: msgType, data: data}:
		return nil
	}
}

func (c *Conn) SendText(ctx context.Context, data []byte) error {
	return c.enqueue(ctx, websocket.MessageText, data)
}

func (c *Conn) SendBinary(ctx context.Context, data []byte) error {
	return c.enqueue(ctx, websocket.MessageBinary, data)
}

func (c *Conn) Close(code int, reason string) error {
	c.signalStop(code, reason, false)
	select {
	case <-c.loopDone:
	case <-time.After(500 * time.Millisecond):
		_ = c.raw.CloseNow()
	}
	return nil
}

func (c *Conn) StopNow() {
	c.signalStop(0, "", true)
	select {
	case <-c.loopDone:
	case <-time.After(250 * time.Millisecond):
		_ = c.raw.CloseNow()
	}
}

type TextSender interface {
	SendText(ctx context.Context, data []byte) error
}

func SendJSON(target TextSender, v any, timeout time.Duration) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	_ = target.SendText(ctx, b)
}

func StartPingLoop(ctx context.Context, target TextSender, interval, writeTimeout time.Duration, pingPayload any) {
	if interval <= 0 {
		interval = 25 * time.Second
	}
	ticker := time.NewTicker(interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				SendJSON(target, pingPayload, writeTimeout)
			}
		}
	}()
}
