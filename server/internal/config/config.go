package config

import (
	"net/netip"
	"os"
	"strconv"
	"strings"
	"time"
)

const DefaultTURNTTL = 6 * time.Hour

type TURNConfig struct {
	URLs     []string
	Secret   string
	TTL      time.Duration
	Username string
	Password string
}

type Config struct {
	Server    ServerConfig
	Log       LogConfig
	Room      RoomConfig
	Relay     RelayConfig
	TURN      TURNConfig
	RateLimit RateLimitConfig
	LAN       LANConfig
}

type ServerConfig struct {
	Addr                  string
	StaticDir             string
	StatsFile             string
	NoticesFile           string
	AdminToken            string
	AllowedOrigins        []string
	TrustedProxies        []netip.Prefix
	InvalidTrustedProxies []string
	STUNServers           []string
	DrainTimeout          time.Duration
	ShutdownTimeout       time.Duration
	ReadHeaderTimeout     time.Duration
	IdleTimeout           time.Duration
	RoomGCInterval        time.Duration
	StatsAutoSaveInterval time.Duration
	CSP                   string
}

type LogConfig struct {
	Level     string
	Format    string
	AddSource bool
}

type RoomConfig struct {
	MaxRooms          int
	MaxRoomsPerIP     int
	WaitPeerTimeout   time.Duration
	HeartbeatTimeout  time.Duration
	MaxTTL            time.Duration
	ReconnectEnabled  bool
	ICERestartEnabled bool
	ManualSASEnabled  bool
	GracePeriod       time.Duration
	MaxMACFailures    int
	BlacklistTTL      time.Duration
}

type RelayConfig struct {
	Enabled             bool
	MaxFrameBytes       int64
	RoomRateBytesSec    int64
	RoomMaxFramesSec    int
	MinRateBillingBytes int
	MinPingInterval     time.Duration
	RoomQuotaBytes      int64
	IPDailyBytes        int64
	GlobalDailyBytes    int64
	WriteTimeout        time.Duration
	WriteQueueSize      int
}

type RateLimitConfig struct {
	RequestsPerMinute     float64
	Burst                 int
	ReadRequestsPerMinute float64
	ReadBurst             int
	ICERequestsPerMinute  float64
	ICEBurst              int
	EntryTTL              time.Duration
	CleanupInterval       time.Duration
}

type LANConfig struct {
	Enabled           bool
	MaxPeersPerGroup  int
	MaxGroups         int
	InviteCooldown    time.Duration
	DeclineCooldown   time.Duration
	InviteTimeout     time.Duration
	HeartbeatInterval time.Duration
	WriteTimeout      time.Duration
	MaxMessageBytes   int64
	MaxFramesSec      int
}

func Load() Config {
	trustedProxies, invalidTrustedProxies := parsePrefixes(envCSV("TRUSTED_PROXIES", []string{"127.0.0.1/32", "::1/128"}))
	return Config{
		Server: ServerConfig{
			Addr:                  envString("SERVER_ADDR", ":8080"),
			StaticDir:             envString("STATIC_DIR", ""),
			StatsFile:             envString("STATS_FILE", "data/stats.json"),
			NoticesFile:           envString("NOTICES_FILE", "data/notices.json"),
			AdminToken:            envString("ADMIN_TOKEN", ""),
			AllowedOrigins:        envCSV("ALLOWED_ORIGINS", nil),
			TrustedProxies:        trustedProxies,
			InvalidTrustedProxies: invalidTrustedProxies,
			STUNServers: envCSV("STUN_SERVERS", []string{
				"stun:stun.miwifi.com:3478",
				"stun:stun.chat.bilibili.com:3478",
				"stun:stun.cloudflare.com:3478",
				"stun:stun.l.google.com:19302",
			}),
			DrainTimeout:          envDuration("DRAIN_TIMEOUT", 5*time.Minute),
			ShutdownTimeout:       envDuration("SHUTDOWN_TIMEOUT", 10*time.Second),
			ReadHeaderTimeout:     envDuration("READ_HEADER_TIMEOUT", 10*time.Second),
			IdleTimeout:           envDuration("IDLE_TIMEOUT", 60*time.Second),
			RoomGCInterval:        envDuration("ROOM_GC_INTERVAL", 5*time.Second),
			StatsAutoSaveInterval: envDuration("STATS_AUTOSAVE_INTERVAL", 5*time.Second),
			CSP: envString(
				"CSP_POLICY",
				"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
			),
		},
		Log: LogConfig{
			Level:     envString("LOG_LEVEL", "info"),
			Format:    envString("LOG_FORMAT", "json"),
			AddSource: envBool("LOG_ADD_SOURCE", false),
		},
		Room: RoomConfig{
			MaxRooms:          envInt("MAX_ROOMS", 5000),
			MaxRoomsPerIP:     envInt("MAX_ROOMS_PER_IP", 3),
			WaitPeerTimeout:   envDuration("WAIT_PEER_TIMEOUT", 10*time.Minute),
			HeartbeatTimeout:  envDuration("HEARTBEAT_TIMEOUT", 60*time.Second),
			MaxTTL:            envDuration("ROOM_MAX_TTL", 6*time.Hour),
			ReconnectEnabled:  envBool("ENABLE_RECONNECT", true),
			ICERestartEnabled: envBool("ENABLE_ICE_RESTART", true),
			ManualSASEnabled:  envBool("ENABLE_MANUAL_SAS", false),
			GracePeriod:       envDuration("RECONNECT_GRACE_PERIOD", 20*time.Second),
			MaxMACFailures:    envInt("MAX_MAC_FAILURES", 5),
			BlacklistTTL:      envDuration("BLACKLIST_TTL", 6*time.Hour),
		},
		Relay: RelayConfig{
			Enabled:             envBool("ENABLE_RELAY", true),
			MaxFrameBytes:       envInt64("RELAY_MAX_FRAME_BYTES", 2*1024*1024),
			RoomRateBytesSec:    envInt64("RELAY_ROOM_RATE_BPS", 25*1024*1024),
			RoomMaxFramesSec:    envInt("RELAY_ROOM_MAX_FPS", 60),
			MinRateBillingBytes: envInt("RELAY_MIN_RATE_BILLING_BYTES", 64*1024),
			MinPingInterval:     envDuration("WS_MIN_PING_INTERVAL", 5*time.Second),
			RoomQuotaBytes:      envInt64("RELAY_ROOM_QUOTA_BYTES", 500*1024*1024),
			IPDailyBytes:        envInt64("RELAY_IP_DAILY_BYTES", 2*1024*1024*1024),
			GlobalDailyBytes:    envInt64("RELAY_GLOBAL_DAILY_BYTES", 50*1024*1024*1024),
			WriteTimeout:        envDuration("RELAY_WRITE_TIMEOUT", 5*time.Second),
			WriteQueueSize:      envInt("RELAY_WRITE_QUEUE_SIZE", 32),
		},
		TURN: TURNConfig{
			URLs:     envCSV("TURN_URLS", nil),
			Secret:   envString("TURN_SECRET", ""),
			TTL:      envDuration("TURN_TTL", DefaultTURNTTL),
			Username: envString("TURN_USERNAME", ""),
			Password: envString("TURN_PASSWORD", ""),
		},
		RateLimit: RateLimitConfig{
			RequestsPerMinute:     envFloat("RATE_LIMIT_RPM", 20),
			Burst:                 envInt("RATE_LIMIT_BURST", 10),
			ReadRequestsPerMinute: envFloat("READ_RATE_LIMIT_RPM", 120),
			ReadBurst:             envInt("READ_RATE_LIMIT_BURST", 40),
			ICERequestsPerMinute:  envFloat("ICE_RATE_LIMIT_RPM", 10),
			ICEBurst:              envInt("ICE_RATE_LIMIT_BURST", 5),
			EntryTTL:              envDuration("RATE_LIMIT_ENTRY_TTL", 15*time.Minute),
			CleanupInterval:       envDuration("RATE_LIMIT_CLEANUP_INTERVAL", 5*time.Minute),
		},
		LAN: LANConfig{
			Enabled:           envBool("LAN_DISCOVERY_ENABLED", false),
			MaxPeersPerGroup:  envInt("LAN_MAX_PEERS_PER_GROUP", 16),
			MaxGroups:         envInt("LAN_MAX_GROUPS", 2000),
			InviteCooldown:    envDuration("LAN_INVITE_COOLDOWN", 5*time.Second),
			DeclineCooldown:   envDuration("LAN_DECLINE_COOLDOWN", time.Minute),
			InviteTimeout:     envDuration("LAN_INVITE_TIMEOUT", 30*time.Second),
			HeartbeatInterval: envDuration("LAN_HEARTBEAT_INTERVAL", 25*time.Second),
			WriteTimeout:      envDuration("LAN_WRITE_TIMEOUT", 5*time.Second),
			MaxMessageBytes:   envInt64("LAN_MAX_MESSAGE_BYTES", 4096),
			MaxFramesSec:      envInt("LAN_MAX_FRAMES_SEC", 20),
		},
	}
}

func envString(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envBool(key string, fallback bool) bool {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		b, err := strconv.ParseBool(v)
		if err == nil {
			return b
		}
	}
	return fallback
}

func envInt(key string, fallback int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		n, err := strconv.Atoi(v)
		if err == nil && n > 0 {
			return n
		}
	}
	return fallback
}

func envInt64(key string, fallback int64) int64 {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err == nil && n > 0 {
			return n
		}
	}
	return fallback
}

func envFloat(key string, fallback float64) float64 {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		f, err := strconv.ParseFloat(v, 64)
		if err == nil && f > 0 {
			return f
		}
	}
	return fallback
}

func envDuration(key string, fallback time.Duration) time.Duration {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		d, err := time.ParseDuration(v)
		if err == nil && d > 0 {
			return d
		}
	}
	return fallback
}

func envCSV(key string, fallback []string) []string {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	parts := strings.Split(v, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		trimmed := strings.TrimSpace(p)
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func parsePrefixes(raw []string) ([]netip.Prefix, []string) {
	out := make([]netip.Prefix, 0, len(raw))
	var invalid []string
	for _, item := range raw {
		p, err := netip.ParsePrefix(item)
		if err == nil {
			out = append(out, p)
			continue
		}
		addr, err := netip.ParseAddr(item)
		if err == nil {
			out = append(out, netip.PrefixFrom(addr, addr.BitLen()))
			continue
		}
		invalid = append(invalid, item)
	}
	return out, invalid
}
