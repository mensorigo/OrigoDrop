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
