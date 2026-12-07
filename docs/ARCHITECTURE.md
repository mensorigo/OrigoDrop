# OrigoDrop Architecture & Critical Invariants

OrigoDrop keeps source files free of inline comments; this document records the non-obvious **"why"** behind cryptographic, concurrency, transport, storage, and lifecycle decisions, mapped to their exact code locations.

For wire format byte layouts and HKDF domain labels, see [PROTOCOL.md](PROTOCOL.md).

---

## 1. Frontend Cryptography & Handshake

### Deterministic Counter Nonce (`frontend/src/crypto/cipher.ts` — `buildNonce`)
- **Why not random 96-bit nonces**: Each direction uses a distinct AES-256-GCM key (`origodrop-a2b-v1` vs `origodrop-b2a-v1`), and `sendCounter` increments strictly monotonically from `0` per session. Encoding `0x00000000 || uint64be(counter)` guarantees zero birthday-collision probability across large multi-gigabyte file transfers.

### 47-Byte AAD Binding (`frontend/src/crypto/cipher.ts` — `buildAAD`)
- **Why every header field is authenticated**: `FRAME_VERSION`, `type`, `flags`, `sessionId`, `fileId`, `seq`, and `counter` are all bound into AES-GCM AAD so neither a malicious relay nor a network attacker can reorder chunks across files, flip `isLast` flags, or transplant ciphertext across sessions.

### Canonical Role Ordering & Salt (`frontend/src/crypto/ecdh.ts` — `deriveSessionKeys`)
- **Why lexicographical `pubA <= pubB`**: Neither peer trusts server-assigned `"host"`/`"guest"` roles for cryptography. Ordering raw 65-byte public keys deterministically guarantees both peers derive identical `transcript = pubA || pubB` and opposite directional keys without trusting signaling metadata.
- **Why session HKDF labels embed `PROTOCOL_VERSION`**: Bumping `PROTOCOL_VERSION` automatically rotates `origodrop-*-vN` and `PROTO_DOMAIN_BYTES` together, preventing silent key-derivation drift.

### Double Async Guard Against `ecdh_pub` Replay (`frontend/src/crypto/ecdhHandshake.ts` — `acceptPeerPub`)
- **Why check `macConfirmed || pendingKeys !== null` both before and after `await deriveSessionKeys`**: Two `ecdh_pub` frames arriving back-to-back could otherwise interleave across the async WebCrypto `await` and overwrite `this.cipher`, resetting `sendCounter` to `0` (AES-GCM nonce reuse) and wiping `SlidingReplayWindow`.

### Protocol Mismatch vs. Security Kick (`frontend/src/transport/roomSession.ts` — `handlePeerPub`)
- **Why `peerProto !== PROTOCOL_VERSION` dissolves locally without sending `mac_fail`**: `mac_fail` signals a potential MITM and triggers immediate server kick + room destruction. A version mismatch is an upgrade issue, not an attack; terminating locally with `ERR_PROTOCOL_MISMATCH` avoids false security alarms.

---

## 2. Frontend Transport, Transfer & Storage

### Per-File Pinned Transport Channel (`frontend/src/transfer/fileSender.ts` — `pumpFileChunks`)
- **Why pin `pinnedCh` for the lifetime of a file transfer**: Relay frames use `256 KiB` chunks while WebRTC P2P defaults to `128 KiB` chunks (automatically negotiated down under `sctp.maxMessageSize`). Switching channels mid-file causes `ERR_FRAME_TOO_LARGE` on P2P and cross-channel `FileComplete` races against in-flight chunks. Sender disk reads are batched in `2 MiB` slices (`fileReadBatchBytes`) to minimize IPC overhead.
- **`seq` vs `counter`**: `seq` is per-file chunk order (`0, 1, 2...`) consumed by `OrderedChunkWriter`; `counter` is per-session encryption order consumed by `SessionCipher`'s nonce and replay window.

### 4-Tier ICE Fallback & ICE Jitter Self-Healing (`server/internal/handler/ice.go`, `frontend/src/transport/webrtc.channel.ts`, `frontend/src/transport/coordinator.ts`)
- **Connectivity chain**: `LAN / IPv6 host` → `domestic + dual-stack STUN` (`miwifi`, `bilibili`, `cloudflare`, `google`) → `optional TURN` (RFC 8489 ephemeral HMAC-SHA1 via `TURN_SECRET` with `6h` default TTL matching `ROOM_MAX_TTL`, or static username+password fallback) → `built-in WSS blind relay`. WebRTC evaluates host, IPv6, STUN, and TURN candidates natively inside a single ICE negotiation; if P2P still does not open within the probe window, `TransportCoordinator` falls back to WSS relay.
- **Scope — ICE jitter self-healing vs. terminal DataChannel**: Single-PC `createOffer({ iceRestart: true })` preserves the existing DTLS/SCTP association and is triggered after `2s` of `iceConnectionState === "disconnected"` (when the path is already stalled) to rescue live P2P transfers before `CreditWindow`'s 15s timeout. Once a DataChannel reaches `closing`/`closed` (terminal state), `canRestartIce()` returns `false` and the session intentionally stays on E2EE WSS relay rather than hot-swapping a second `RTCPeerConnection` mid-session (a fresh PC is created automatically if WebSocket reconnects via `reconnectService`).
- **Immediate failover, rollback & budget reset**: `isOpen()` returns `false` on `iceConnectionState === "failed" | "closed"`, and `onIceFailed` immediately degrades `p2p_connected` → `relay_connected` so new transfers do not stall. Only the `isInitiator` peer in `signalingState === "stable"` sends restart offers; if signaling send fails or no answer arrives within `10s`, `WebRTCChannel` rolls back `have-local-offer` to `stable` and ignores any late stale answers. `restartIce()` returns whether an offer was sent before counting against the 3-attempt budget (`2s` debounce, `15s` cooldown), and `onIceConnected` resets the budget after `10s` of stability. Because active file transfers pin `pinnedCh`, background P2P recovery never disrupts in-flight WSS transfers.
- **Credential endpoint protection**: `GET /api/ice-servers` uses a dedicated `10 RPM / burst 5` per-IP rate limiter in `server/main.go` and validates `stun:`/`stuns:`/`turn:`/`turns:` URL schemes at startup.

### Credit-Based Flow Control & Receiver Stall Watchdog (`frontend/src/transfer/creditWindow.ts`, `frontend/src/transfer/fileReceiver.ts`)
- **Why initial `16 MiB` window, `4 MiB` ack step, 15s overall deadline**: Prevents the sender from saturating browser memory or WebRTC DataChannel buffers during gigabyte transfers while keeping high-BDP LAN and WAN links fed. `waitFor(neededBytes, timeoutMs)` computes a single overall `deadline = Date.now() + timeoutMs` across loop iterations, so even a slow-trickle peer sending 1-byte `CreditAck`s still fails cleanly with `ERR_CONN_INTERRUPTED` after 15 seconds.
- **Non-positive grants & negative balance**: `grant()` ignores non-finite or `<= 0` values; `consume()` intentionally allows the balance to go negative if a peer under-acknowledges, faithfully reflecting the credit deficit instead of silently clamping to zero.
- **20s receiver stall watchdog**: Because the frozen v1 wire protocol has no sender-abort frame and P2P can drop while WSS stays alive, `FileReceiver` arms a `20s` per-file inactivity timer after `FileAccept` (reset on every incoming chunk). Exceeding `20s` without progress aborts the sink, releases `sessionMemUsed`, marks the item `failed`, and closes the batch tracker; choosing `20s` (> sender's 15s credit timeout) avoids prematurely aborting a transfer rescued by ICE jitter self-healing.

### Four-Tier Disk Sink Fallback & Write Coalescing (`frontend/src/storage/sinkFactory.ts`, `frontend/src/storage/bufferedStreamWriter.ts`)
- **Why `FSA → OPFS → Blob (≤ 50 MiB) → ServiceWorker (> 50 MiB)`**:
  1. **File System Access API (`FSA`)** streams directly to disk with near-zero RAM on desktop Chromium.
  2. **Origin Private File System (`OPFS`)** persists partial `.part` files for byte-level resume across refreshes, verified with full-file streaming SHA-256 on completion.
  3. **In-memory `Blob`** handles small files (≤ 50 MiB, bounded by the `1 GiB` session cap) reliably on iOS Safari, Firefox, and private browsing modes where OPFS/ServiceWorker streaming is restricted.
  4. **ServiceWorker streaming (`SW`)** handles > 50 MiB files on browsers without FSA/OPFS without exhausting tab RAM.
- **2 MiB Write Coalescing**: `FSA` and `OPFS` wrap their `FileSystemWritableFileStream` in `BufferedStreamWriter` (`diskWriteBufferBytes = 2 MiB`) to avoid per-chunk cross-process IPC bottlenecks on gigabit LANs.

### External Session Store (`frontend/src/hooks/sessionStore.ts`, `frontend/src/hooks/useOrigoDrop.ts`)
- **Why `SessionStore` + `useSyncExternalStore`**: Top-level room/transfer orchestration lives in a pure TypeScript `SessionStore` backed by `sessionStateReducer`, keeping `useOrigoDrop.ts` a thin React adapter with zero mirrored `useRef`s or stale-closure drift.

### Verification Beat Timings (`frontend/src/hooks/useRoomFlow.ts`)
- `KEX_BEAT_MS (380ms)`, `AUTH_BEAT_MS (380ms)`, `VERIFIED_HOLD_MS (560ms)`, `EXIT_SAFETY_MS (320ms)`: Pure UI transition choreography between the lobby verification stepper and the room stage (skipped immediately under `prefers-reduced-motion` or hidden tabs). Protocol state lives strictly in `RoomSession`.

---

## 3. Backend Room Lifecycle, Concurrency & Security

### Lock & Domain Boundary (`server/internal/room/manager.go` & `server/internal/ws/room_quota.go`)
- **Why `ws` never touches `Room.Mu` or `Room.Peers`**: All room mutex discipline stays inside package `room` (`OtherPeer`, `withRoomLock`, `withRoomWrite`). Relay byte quotas and rate limiters live in `ws.RoomRelayQuota`, cleaned up via `Manager.SetOnRoomDestroyed`.
- **Why `withRoomLock` takes a write lock (`r.Mu.Lock()`)**: Its callers (`TouchPong`, `MarkVerifyReady`) mutate peer/room state (`LastPong`, `VerifyReady`). Pure reads (`OtherPeer`) use `r.Mu.RLock()`.

### Reconnect Slot Resolution (`server/internal/room/manager.go` — `JoinWithResume`)
- Three mutually exclusive paths:
  1. Valid `(slot, resumeToken)` claimed from `reconnect.Service` within grace period → restores original slot (`Restored: true`).
  2. Active peers + active reserved slots ≥ 2 → rejects with `ERR_ROOM_FULL` (prevents 3rd-party hijacking during grace window).
  3. Otherwise allocates `"host"` unless `"host"` is occupied or reserved, in which case `"guest"`.

### Blacklist TTL Starts at Destruction (`server/internal/room/gc.go` — `destroyLocked`)
- **Why `now.Add(m.cfg.BlacklistTTL)` instead of `CreatedAt + BlacklistTTL`**: Since `ROOM_MAX_TTL` and `BLACKLIST_TTL` are both 6 hours, measuring from `CreatedAt` would leave a 5h59m room with only 1 minute of blacklist protection after closing.

### Immediate Kick on `mac_fail` (`server/internal/ws/handler.go` — `case "mac_fail"`)
- **Why kick on first failure and destroy room at `MaxMACFailures` (5)**: A failed HMAC key confirmation indicates either a wrong secret or an active tampering attempt; immediately evicting the unverified peer protects the room while allowing the host to wait for the legitimate peer up to 5 attempts before permanently burning the room.

### Binary Relay Check Ordering & Async Write Pump (`server/internal/ws/handler.go`, `server/internal/ws/conn_writer.go`)
- **Order**: `MaxFrameBytes` → `OtherPeer` (validated with `hasMatchingPeer`) → `RoomRelayQuota.Consume` → `waitRoomRate` (outside mutex, applied even before quota rejection) → `quotaOk` → IP/Global `RelayBudget` → bounded async `SendBinary`.
- **Why**: Avoids charging relay quotas when the peer has already disconnected, prevents unthrottled quota-rejection loops, and ensures `WaitN` never blocks while holding `RoomRelayQuota.mu`. Each WebSocket connection runs a dedicated `writeLoop` with a bounded channel (`RELAY_WRITE_QUEUE_SIZE`, default 32 frames) so simultaneous bidirectional transfers cannot mutually block `readLoop`, while draining pending control text frames before closing.
- **First-frame resume auth**: Reconnect credentials (`slot`, `resumeToken`) are transmitted in the first WebSocket `"resume"` envelope (`?resume=1`) rather than the URL query string so reverse-proxy access logs never capture resume tokens.

### Privacy-Preserving IP Prefix & Log Masking (`server/internal/middleware/ip.go`, `server/internal/logger/logger.go`)
- **IPv6 `/64` normalization**: Residential IPv6 clients rotate interface IDs (low 64 bits) frequently; grouping by `/64` prevents trivial per-IP rate-limit bypass while remaining memory-only.
- **`MaskRoomID`**: Truncates room identifiers in structured logs so operational logs never leak full routable room IDs.

### Read API Rate Limiting & Peer Ownership Checks (`server/main.go`, `server/internal/room/manager.go`)
- **Read vs. write rate limiters**: `GET /api/stats` and `GET /api/notices` use a dedicated read limiter (`120 RPM / burst 40`) so 15s home polling never hits 429 while still preventing abusive scraping; `GET /api/ice-servers` uses a stricter `10 RPM / burst 5` limiter to prevent unauthenticated TURN credential harvesting.
- **`hasMatchingPeer(r, slot, peerID)`**: All state-mutating room operations (`Leave`, `Dissolve`, `ReportMACFailure`, `KickAndReset`, `MarkVerifyReady`) validate `peerID` so a stale socket racing with a reconnected peer can never mutate or kick the new slot holder.

---

## 4. Layering, Single Sources of Truth & CI Gates

- **Canonical `types/` & `lib/` entry points**: `ErrorCode` (`frontend/src/types/error.ts`, derived from `ERROR_CODES`) and `DerivedIdentity` (`frontend/src/types/identity.ts`) are imported exclusively from `types/` with no re-exports. Raster image MIME whitelists live solely in `frontend/src/lib/media.ts` and are reused by `storage/sanitize.ts` and `transfer/mediaThumbnail.ts`.
- **Zero-dependency mechanical checks (`frontend/scripts/`)**: Instead of pulling heavy ESLint plugin trees for a handful of rules, four small Node scripts sharing `scripts/walk.mjs` run in `npm run check` and `.github/workflows/ci.yml`:
  - `check-boundaries.mjs`: Enforces unidirectional layer imports (static, dynamic `import()`, and side-effect imports).
  - `check-style.mjs`: Enforces bare `setTimeout`/`setInterval` (compatible with both browser and Node/Vitest without stubbing `window`).
  - `check-error-codes.mjs`: Parses all Go `ERR_*` constants in `server/internal/errs/errs.go` and verifies every backend code is mapped in `frontend/src/types/error.ts`.
  - `check-versions.mjs`: Verifies version and Go toolchain consistency across `package.json`, `app.config.ts`, `Dockerfile`, `docker-compose.yml`, `server/go.mod`, and both `README` files.
- **Dual-browser E2E & backend formatting gate**: `.github/workflows/ci.yml` runs `gofmt -l .`, `go vet`, `go test -race`, frontend checks/unit tests/build, and a Playwright dual-Chromium E2E job (`frontend/e2e/room.spec.ts`) against the compiled single binary.
