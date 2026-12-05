# Security Policy

## Supported Versions

Security fixes are provided for the latest release line:

| Version | Supported |
| --- | --- |
| `v1.2.x` | Yes |
| `< v1.2` | No |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

If you discover a security issue in OrigoDrop (cryptographic implementation, WebRTC/WSS transport, origin/CORS/CSP handling, admin notice authentication, or server DoS), please report it privately via GitHub Security Advisories:

- https://github.com/mensorigo/OrigoDrop/security/advisories/new

Please include:

- A clear description of the vulnerability and its impact.
- Minimal reproduction steps or a proof of concept.
- The affected version or commit hash.

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Protocol Specification

The frozen v1 wire protocol (HKDF derivation, ECDH handshake, key confirmation MAC, AES-256-GCM framing, and replay protection) is documented in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## STUN / TURN Privacy Considerations

- **Default STUN providers**: By default, OrigoDrop configures `stun:stun.miwifi.com:3478`, `stun:stun.chat.bilibili.com:3478`, `stun:stun.cloudflare.com:3478`, and `stun:stun.l.google.com:19302` for NAT traversal. STUN servers observe client public IP addresses and ports during ICE candidate gathering, but never receive room secrets or transfer payloads.
- **Overriding STUN / self-hosting TURN**: Operators with strict privacy requirements can override `STUN_SERVERS` with self-hosted STUN endpoints and deploy a self-hosted `coturn` instance over TLS (`turns:`) using `TURN_SECRET` (`static-auth-secret`, NTP clock sync, and `user-quota`/`total-quota`). While a TURN server can observe encrypted packet metadata (IPs, timing, sizes), all file and message payloads remain end-to-end encrypted with AES-256-GCM.
