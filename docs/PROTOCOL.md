# OrigoDrop Wire Protocol Specification (Frozen: `PROTOCOL_VERSION = 1`)

This document is the single source of truth for the OrigoDrop v1.2.x+ wire protocol.

**Compatibility rule**: The v1 wire layout below is **frozen**. Any breaking change to key derivation, handshake MAC payload, frame header, AAD layout, or `FrameType` semantics **must** increment `PROTOCOL_VERSION` in `frontend/src/types/protocol.ts`.

---

## 1. Versioning & Negotiation

| Layer | Field / Constant | Value | Mismatch Behavior |
| --- | --- | --- | --- |
| Signaling envelope | `v` | `1` | Server ignores envelopes where `v != 1` |
| Wire protocol | `PROTOCOL_VERSION` (`ecdh_pub.proto`) | `1` | Peer rejects handshake immediately with `ERR_PROTOCOL_MISMATCH` without triggering `mac_fail` or kick |
| Encrypted frame AAD | `FRAME_VERSION` | `1` | AES-GCM authentication fails (`ERR_CRYPTO_FAILED`) |

---

## 2. Room Secret & Key Derivation (HKDF-SHA256)

From 16 random bytes (128-bit entropy, encoded as 28-char Crockford Base32: 26 data chars + 2 mod-1021 check chars, grouped as 7×4 in URL `#fragment`):

| Output | Salt | Info Label | Length |
| --- | --- | --- | --- |
| `roomId` (hex) | empty (`Uint8Array(0)`, equivalent to 32 zero bytes per RFC 5869) | `origodrop-room-id-v1` | 16 bytes (32 hex chars) |
| `psk` | empty (`Uint8Array(0)`, equivalent to 32 zero bytes per RFC 5869) | `origodrop-psk-v1` | 32 bytes |

---

## 3. Ephemeral ECDH Handshake & Key Confirmation

1. Each peer generates an ephemeral P-256 ECDH key pair and sends:
   ```json
   { "v": 1, "type": "ecdh_pub", "pub": "<base64 raw uncompressed 65B pubkey>", "proto": 1 }
   ```
2. On receiving `ecdh_pub`:
   - Verify `proto === PROTOCOL_VERSION`; mismatch terminates locally with `ERR_PROTOCOL_MISMATCH`.
   - Reject any replayed `ecdh_pub` once keys are derived or confirmed within a handshake cycle (prevents AES-GCM nonce reuse and replay-window reset).
3. Canonical role ordering: lexicographically compare raw public keys (`pubA <= pubB`). The peer owning `pubA` is role `"A"`; the other is `"B"`.
4. Derive session material via HKDF-SHA256 with `IKM = sharedSecret || psk`, `salt = pubA || pubB` (all session HKDF info labels automatically bind to `PROTOCOL_VERSION`):

| Output | Info Label | Length |
| --- | --- | --- |
| `keyA2B` (AES-256-GCM) | `origodrop-a2b-v${PROTOCOL_VERSION}` (`v1`) | 32 bytes |
| `keyB2A` (AES-256-GCM) | `origodrop-b2a-v${PROTOCOL_VERSION}` (`v1`) | 32 bytes |
| `macKey` (HMAC-SHA256) | `origodrop-mac-v${PROTOCOL_VERSION}` (`v1`) | 32 bytes |
| `sessionId` | `origodrop-sid-v${PROTOCOL_VERSION}` (`v1`) | 16 bytes |
| `sasBytes` | `origodrop-sas-v${PROTOCOL_VERSION}` (`v1`) | 4 bytes (`uint32be % 1_000_000`, 6-digit zero-padded) |

5. Key confirmation MAC (`HMAC-SHA256(macKey, payload)`):
   ```
   payload = UTF8("origodrop-proto-v" + PROTOCOL_VERSION) || UTF8(role) || pubA || pubB
   ```
   Peers exchange `{ "v": 1, "type": "key_confirm", "mac": "<base64>" }` and verify using the peer's expected role (anti-reflection).

---

## 4. Encrypted Binary Frame Format (AES-256-GCM)

### Frame Layout (30-byte header + ciphertext + 16-byte GCM tag)

| Offset | Size | Type | Field |
| --- | --- | --- | --- |
| `0` | 8 B | `uint64be` | `counter` (strictly monotonic per direction, starts at `0`) |
| `8` | 1 B | `uint8` | `type` (`FrameType`) |
| `9` | 1 B | `uint8` | `flags` (bit 0 = `isLast` for `FileChunk`) |
| `10` | 4 B | `uint32be` | `seq` (chunk sequence number, `0`-based) |
| `14` | 16 B | `bytes[16]` | `fileId` (`0x00 * 16` for non-file frames) |
| `30` | N + 16 B | `bytes` | AES-256-GCM ciphertext + 16-byte authentication tag |

### Nonce (12 bytes)
```
nonce = 0x00000000 || uint64be(counter)
```

### Additional Authenticated Data — AAD (47 bytes)

| Offset | Size | Field |
| --- | --- | --- |
| `0` | 1 B | `FRAME_VERSION` (`1`) |
| `1` | 1 B | `type` (`FrameType`) |
| `2` | 1 B | `flags` |
| `3` | 16 B | `sessionId` |
| `19` | 16 B | `fileId` |
| `35` | 4 B | `uint32be(seq)` |
| `39` | 8 B | `uint64be(counter)` |

### Replay Protection
Receivers enforce a 64-frame sliding replay window over `counter` per session direction.

---

## 5. `FrameType` Enumeration

| Value | Name | Payload |
| --- | --- | --- |
| `0x01` | `Text` | UTF-8 JSON `{ id?, text }` |
| `0x02` | `Image` | Legacy inline image frame |
| `0x03` | `FileMeta` | UTF-8 JSON `{ fileId, name, size, totalChunks, chunkSize, thumbnail?, mediaKind?, duration? }` |
| `0x04` | `FileAccept` | UTF-8 JSON `{ fileId }` |
| `0x05` | `FileChunk` | Raw file slice bytes |
| `0x06` | `CreditAck` | UTF-8 JSON `{ fileId, ackOffset, creditBytes }` |
| `0x07` | `FileComplete` | UTF-8 JSON `{ fileId, totalBytes }` |
| `0x08` | `ReadAck` | UTF-8 JSON `{ ids: string[] }` |
| `0x10` | `EncSignal` | UTF-8 JSON WebRTC SDP/ICE payload (also wrapped in `enc_signal` WS envelope during setup) |
