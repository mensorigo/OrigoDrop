package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/signal"
	"sync/atomic"
	"syscall"
	"time"

	"origodrop/server/internal/config"
	"origodrop/server/internal/handler"
	"origodrop/server/internal/lan"
	"origodrop/server/internal/logger"
	"origodrop/server/internal/middleware"
	"origodrop/server/internal/notice"
	"origodrop/server/internal/reconnect"
	"origodrop/server/internal/room"
	"origodrop/server/internal/stats"
	"origodrop/server/internal/ws"
)

func main() {
	cfg := config.Load()
	log := logger.New(cfg.Log)
	if cfg.Relay.Enabled && cfg.Relay.MaxFrameBytes < 300*1024 {
		log.Warn("RELAY_MAX_FRAME_BYTES is below default client relay chunk + overhead", "maxFrameBytes", cfg.Relay.MaxFrameBytes)
	}
	if len(cfg.Server.AllowedOrigins) == 0 {
		log.Warn("ALLOWED_ORIGINS is empty; falling back to Host header comparison (set ALLOWED_ORIGINS explicitly in production)")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()

	var draining atomic.Bool

	extractor := middleware.NewClientIPExtractor(cfg.Server.TrustedProxies)
	limiter := middleware.NewIPRateLimiter(cfg.RateLimit)
	limiter.StartGC(bgCtx, cfg.RateLimit.CleanupInterval)
	readLimiterCfg := cfg.RateLimit
	if readLimiterCfg.RequestsPerMinute < cfg.RateLimit.ReadRequestsPerMinute {
		readLimiterCfg.RequestsPerMinute = cfg.RateLimit.ReadRequestsPerMinute
	}
	if readLimiterCfg.Burst < cfg.RateLimit.ReadBurst {
		readLimiterCfg.Burst = cfg.RateLimit.ReadBurst
	}
	readLimiter := middleware.NewIPRateLimiter(readLimiterCfg)
	readLimiter.StartGC(bgCtx, readLimiterCfg.CleanupInterval)

	iceLimiterCfg := cfg.RateLimit
	iceLimiterCfg.RequestsPerMinute = cfg.RateLimit.ICERequestsPerMinute
	iceLimiterCfg.Burst = cfg.RateLimit.ICEBurst
	iceLimiter := middleware.NewIPRateLimiter(iceLimiterCfg)
	iceLimiter.StartGC(bgCtx, iceLimiterCfg.CleanupInterval)

	for _, invalidProxy := range cfg.Server.InvalidTrustedProxies {
		log.Warn("invalid TRUSTED_PROXIES entry ignored", "entry", invalidProxy)
	}
	for _, warn := range handler.ValidateICEConfig(cfg.Server.STUNServers, cfg.TURN) {
		log.Warn(warn)
	}

	reconnectSvc := reconnect.NewService(cfg.Room.ReconnectEnabled, cfg.Room.GracePeriod)
	roomMgr := room.NewManagerWithReconnect(cfg.Room, cfg.Relay.RoomMaxFramesSec, log, reconnectSvc)
	roomMgr.StartGC(bgCtx, cfg.Server.RoomGCInterval)

	statStore, err := stats.NewStoreWithFile(cfg.Server.StatsFile)
	if err != nil {
		log.Warn("failed to load stats file, starting from zero", "path", cfg.Server.StatsFile, "err", err)
	}
	statStore.StartAutoSave(bgCtx, cfg.Server.StatsAutoSaveInterval, func(saveErr error) {
		log.Warn("failed to persist stats", "err", saveErr)
	})
	noticeStore, err := notice.NewStore(cfg.Server.NoticesFile)
	if err != nil {
		log.Warn("failed to load notices file, starting empty", "path", cfg.Server.NoticesFile, "err", err)
	}
	budget := ws.NewRelayBudget(cfg.Relay.IPDailyBytes, cfg.Relay.GlobalDailyBytes)
	wsHandler := ws.NewHandler(roomMgr, budget, extractor, cfg, log)
	var lanHub *lan.Hub
	var lanHandler *lan.Handler
	if cfg.LAN.Enabled {
		lanHub = lan.NewHub(cfg.LAN)
		lanHandler = lan.NewHandler(lanHub, extractor, cfg.LAN, cfg.Server.AllowedOrigins, log)
	}

	mux := http.NewServeMux()
	mux.Handle("GET /healthz", handler.Health(roomMgr, &draining))
	mux.Handle("GET /ws/room/{roomId}", limiter.Middleware(extractor)(wsHandler))
	mux.Handle("GET /api/lan/status", readLimiter.Middleware(extractor)(lan.StatusHandler(cfg.LAN)))
	if lanHandler != nil {
		mux.Handle("GET /ws/lan", limiter.Middleware(extractor)(lanHandler))
	}
	mux.Handle("GET /api/ice-servers", iceLimiter.Middleware(extractor)(handler.ICE(
		cfg.Server.STUNServers,
		cfg.TURN,
		cfg.Relay.Enabled,
		reconnectSvc.Enabled(),
		reconnectSvc.GracePeriod().Milliseconds(),
		cfg.Room.ICERestartEnabled,
		cfg.Room.ManualSASEnabled,
	)))
	mux.Handle("GET /api/stats", readLimiter.Middleware(extractor)(handler.GetStats(statStore, roomMgr)))
	mux.Handle("POST /api/stats/visit", limiter.Middleware(extractor)(handler.RecordVisitStat(statStore, roomMgr)))
	mux.Handle("POST /api/stats/transfer", limiter.Middleware(extractor)(handler.RecordTransferStat(statStore, roomMgr)))
	mux.Handle("GET /api/notices", readLimiter.Middleware(extractor)(notice.NewPublicHandler(noticeStore)))
	if len(cfg.Server.AdminToken) >= notice.MinAdminTokenLength {
		adminNotice := limiter.Middleware(extractor)(notice.NewAdminHandler(noticeStore, cfg.Server.AdminToken))
		mux.Handle("POST /api/admin/notices", adminNotice)
		mux.Handle("DELETE /api/admin/notices", adminNotice)
	} else if cfg.Server.AdminToken != "" {
		log.Warn("ADMIN_TOKEN too short, admin notice endpoints disabled", "minLength", notice.MinAdminTokenLength)
	}
	mux.Handle("GET /", spaHandler(cfg.Server.StaticDir))

	rootHandler := middleware.Recover(log)(
		middleware.SecurityHeaders(cfg.Server.CSP)(mux),
	)

	srv := &http.Server{
		Addr:              cfg.Server.Addr,
		Handler:           rootHandler,
		ReadHeaderTimeout: cfg.Server.ReadHeaderTimeout,
		IdleTimeout:       cfg.Server.IdleTimeout,
	}

	go func() {
		log.Info("server starting", "addr", cfg.Server.Addr, "relay", cfg.Relay.Enabled, "staticDir", cfg.Server.StaticDir)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error("server failed", "err", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	stop()
	draining.Store(true)
	wsHandler.SetDraining(true)
	if lanHandler != nil {
		lanHandler.SetDraining(true)
	}
	if lanHub != nil {
		lanHub.CloseAll()
	}

	active := roomMgr.ActiveRoomCount()
	if active > 0 && cfg.Server.DrainTimeout > 0 {
		log.Info("server draining active rooms", "activeRooms", active, "timeout", cfg.Server.DrainTimeout.String())
		forceCtx, forceStop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		drainDeadline := time.NewTimer(cfg.Server.DrainTimeout)
		ticker := time.NewTicker(500 * time.Millisecond)
	drainLoop:
		for {
			select {
			case <-forceCtx.Done():
				log.Warn("force shutdown signal received during drain", "activeRooms", roomMgr.ActiveRoomCount())
				break drainLoop
			case <-drainDeadline.C:
				log.Warn("drain timeout reached", "activeRooms", roomMgr.ActiveRoomCount())
				break drainLoop
			case <-ticker.C:
				if roomMgr.ActiveRoomCount() == 0 {
					log.Info("all active rooms drained")
					break drainLoop
				}
			}
		}
		ticker.Stop()
		drainDeadline.Stop()
		forceStop()
	}

	bgCancel()
	log.Info("server shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), cfg.Server.ShutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Error("server shutdown error", "err", err)
	}
	if err := statStore.Flush(); err != nil {
		log.Warn("final stats flush failed", "err", err)
	}
}
