<div align="center">
  <img src="frontend/public/icons/logo.svg" alt="OrigoDrop Logo" width="76" height="76" />
  <h1>OrigoDrop</h1>
  <p>
    <strong>Zero-retention, sign-up-free end-to-end encrypted browser transfer tool</strong><br />
    1-on-1 Single-Use Room · WebCrypto E2EE · WebRTC P2P First · Single-Binary Go Deployment
  </p>
  <p>
    <a href="https://github.com/mensorigo/OrigoDrop/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/mensorigo/OrigoDrop?label=Release&color=111827" /></a>
    <img alt="Go" src="https://img.shields.io/badge/Go-1.24-00ADD8?logo=go&logoColor=white" />
    <img alt="React" src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" />
    <img alt="License" src="https://img.shields.io/badge/License-MIT-10B981" />
  </p>
  <p>
    English | <a href="README.zh-CN.md">简体中文</a>
  </p>
</div>

<p align="center">
  <img src="assets/preview-en.jpg" alt="OrigoDrop Preview" width="90%" />
</p>

---

## Overview

**OrigoDrop** is an open-source web app for instant cross-device transfers with no accounts, no client installation, and no cloud database. All text, images, and files are end-to-end encrypted locally in the browser and sent directly over WebRTC P2P (with automatic fallback to an encrypted blind relay under restrictive networks). Closing or refreshing the tab immediately wipes all session state.

## Key Features

- **Native Browser E2EE**: Built on WebCrypto (ECDH P-256 + AES-256-GCM). Session secrets remain strictly on-device and in the URL `#` fragment, never sent to the server.
- **1-on-1 Single-Use Rooms**: Pair via share link, QR code, or 28-character (128-bit) pairing code, with an optional 6-digit verification code (SAS). Any exit or disconnect dissolves the room immediately.
- **P2P First with Encrypted Relay Fallback**: Prefers direct WebRTC DataChannel links over open and local networks, falling back seamlessly to an in-memory encrypted WSS relay behind strict firewalls or symmetric NATs.
- **Rich Transfer Experience**: Supports encrypted text, external-link confirmation, read receipts, drag-and-drop or clipboard paste, lossless image preview, and chunked streaming for large files.
- **Single-Binary Deployment**: The Go backend embeds frontend static assets with zero database dependencies.
- **Modern UI & i18n**: Smooth light/dark theme transitions, English & Simplified Chinese (`en-US` / `zh-CN`), and responsive layout.

---

## Quick Start

Requirements: `Node.js 20+`, `Go 1.27+`

### Local Development

Start the backend and frontend in **two separate terminals**:

```bash
# Terminal 1: Go backend (:8080)
cd server && ALLOWED_ORIGINS="http://localhost:5173" go run .
```

```bash
# Terminal 2: Vite frontend (:5173)
cd frontend && npm ci && npm run dev
```

Open `http://localhost:5173` in your browser. Vite automatically proxies `/api` and `/ws` to `http://localhost:8080` (see [`frontend/vite.config.ts`](frontend/vite.config.ts)).

### Production Build (Single Binary)

```bash
cd frontend && npm ci && npm run build
cd .. && find server/dist -mindepth 1 ! -name '.gitkeep' -delete && cp -r frontend/dist/. server/dist/
cd server && go build -o origodrop .
ALLOWED_ORIGINS="https://your-domain.example" ./origodrop
```

### Docker

```bash
cp .env.example .env
# Edit ALLOWED_ORIGINS (and optional ADMIN_TOKEN) in .env
docker compose up -d --build
```

---

## Configuration

| Variable | Description | Default |
| --- | --- | --- |
| `HOST_PORT` | Host port mapped to container `:8080` (`docker-compose.yml`) | `8080` |
| `SERVER_ADDR` | Server listen address | `:8080` |
| `ALLOWED_ORIGINS` | Allowed origins (comma-separated, required in production) | empty |
| `STATIC_DIR` | External frontend `dist` directory for zero-restart hot updates | empty (embedded) |
| `DRAIN_TIMEOUT` | Max graceful drain time for active rooms on `SIGTERM` | `5m` |
| `TRUSTED_PROXIES` | Trusted reverse-proxy CIDRs (comma-separated) | `127.0.0.1/32,::1/128` |
| `ENABLE_RELAY` | Enable encrypted WSS relay fallback when P2P is blocked | `true` |
| `ENABLE_RECONNECT` | Enable transient-disconnect auto-reconnect grace window | `true` |
| `ENABLE_ICE_RESTART` | Enable WebRTC ICE jitter self-healing restart | `true` |
| `STUN_SERVERS` | Comma-separated STUN servers (defaults to domestic + dual-stack) | 4 STUN servers |
| `TURN_URLS` / `TURN_SECRET` | Optional TURN servers & RFC 8489 HMAC secret (`TURN_TTL` default `6h`) | empty |
| `ADMIN_TOKEN` | Bearer token enabling `POST/DELETE /api/admin/notices` (disabled if empty or `< 16` chars) | empty |
| `VITE_APP_VERSION` | Footer version string at frontend build time | `v1.2.16` |

> Enable HTTPS / WSS in production (required by WebCrypto and WebRTC) and allow WebSocket upgrades on your reverse proxy. For zero-disconnect backend upgrades, pair `GET /healthz` (`503` while draining) with blue-green upstreams in Caddy/Nginx. See [`.env.example`](.env.example) for a ready-to-use template, [`docs/DEPLOY.md`](docs/DEPLOY.md) for automated single-binary deployment via GitHub Actions, and [`server/internal/config/config.go`](server/internal/config/config.go) for additional options.

---

## Security & Disclaimer

- **Security Model**:
  - Encryption keys stay strictly on-device and inside the URL `#` fragment; the server never sees plaintext payloads or session keys.
  - **Server-visible metadata**: For routing, rate limiting, and relay protection, the server observes derived `roomId`, client IP (IPv4 address or IPv6 `/64` prefix, held in memory only), plaintext signaling event types and timestamps (`ecdh_pub`, `key_confirm`, `joined`, etc.), and encrypted relay frame sizes/timing. Zero retention is not an anonymity network.
  - **Room lifecycle**: Intentional exit, page refresh, or tab close dissolves the room immediately and blacklists the `roomId` for 6 hours. For unexpected network blips, an optional 20-second reconnect grace period (`ENABLE_RECONNECT=true` by default; set `ENABLE_RECONNECT=false` to enforce strict immediate teardown) allows automatic reconnection with fresh ECDH key renegotiation.
  - The application uses no database and never persists payloads, messages, keys, or client IPs to disk (only anonymous aggregate site counters in `stats.json` and admin announcements in `notices.json` are stored on disk; reverse-proxy access logs depend on your deployment setup).
- **Transport Limits**: Direct WebRTC P2P transfers bypass the server with no relay quota. When restrictive networks fall back to the encrypted WSS relay, transfers are subject to the deployment's bandwidth and capacity protection limits (configurable via environment variables in [`server/internal/config/config.go`](server/internal/config/config.go)).
- **Disclaimer**: OrigoDrop provides a technically neutral encrypted transport channel; illegal, infringing, or malicious transfers are strictly prohibited and remain the sole responsibility of users. Direct WebRTC connections may expose your IP address to the connected peer.
- **Wire Protocol & Architecture**: See the frozen v1 wire specification in [docs/PROTOCOL.md](docs/PROTOCOL.md) and core design invariants in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Vulnerability Reporting**: Please report security issues privately — see [SECURITY.md](SECURITY.md).

## Feedback & Contributing

Issues, bug reports, feature ideas, and Pull Requests are always welcome — feel free to fork the repository and build together.

## License

Licensed under the [MIT License](LICENSE).
