import { SessionCipher, ZERO_FILE_ID } from "@/crypto/cipher";
import { encodeBase64 } from "@/crypto/crockford";
import { EcdhHandshake } from "@/crypto/ecdhHandshake";
import { AppError } from "@/errors/appError";
import {
  FrameType,
  PROTOCOL_VERSION,
  type EncSignalPayload,
  type OutgoingSignalEnvelope,
} from "@/types/protocol";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export interface HandshakeControllerDeps {
  sendEnvelope: (env: OutgoingSignalEnvelope) => void;
  onSasCodeChange: (sas: string | null) => void;
  onProtocolMismatch: () => void;
  onMacFail: (err: AppError) => void;
  onReady: (isInitiator: boolean) => void;
  onRemoteSignal: (sig: EncSignalPayload) => Promise<void>;
  onAppFrame: (
    type: FrameType,
    seq: number,
    fileIdBytes: Uint8Array,
    plaintext: Uint8Array,
  ) => Promise<void>;
}

const MAX_DEFERRED_INBOUND_FRAMES = 32;

export class SessionHandshakeController {
  private handshake: EcdhHandshake | null = null;
  private deferredInboundFrames: Uint8Array[] = [];

  constructor(private readonly deps: HandshakeControllerDeps) {}

  init(psk: Uint8Array): void {
    this.deferredInboundFrames = [];
    this.handshake = new EcdhHandshake(psk);
  }

  reset(): void {
    this.deferredInboundFrames = [];
    this.handshake?.reset();
  }

  destroy(): void {
    this.deferredInboundFrames = [];
    this.handshake?.reset();
    this.handshake = null;
  }

  getCipher(): SessionCipher | null {
    return this.handshake?.getCipher() ?? null;
  }

  async begin(): Promise<void> {
    if (!this.handshake) return;
    await this.handshake.begin((pub) => {
      this.deps.sendEnvelope({
        v: 1,
        type: "ecdh_pub",
        pub,
        proto: PROTOCOL_VERSION,
      });
    });
  }

  async handlePeerPub(pubBase64: string, peerProto?: number): Promise<boolean> {
    if (!this.handshake) return false;
    if (peerProto !== PROTOCOL_VERSION) {
      this.deps.onProtocolMismatch();
      return false;
    }
    await this.begin();
    const accepted = await this.handshake.acceptPeerPub(pubBase64);
    if (!accepted) return true;
    this.deps.onSasCodeChange(accepted.sasCode);
    this.deps.sendEnvelope({ v: 1, type: "key_confirm", mac: accepted.macBase64 });
    const deferredMac = this.handshake.takeDeferredPeerMac();
    if (deferredMac) {
      await this.handleKeyConfirm(deferredMac);
    }
    return true;
  }

  async handleKeyConfirm(macBase64: string): Promise<void> {
    if (!this.handshake) return;
    const res = await this.handshake.confirmPeerMac(macBase64);
    if (res.alreadyConfirmed) return;
    if (!res.ok || !res.keys) {
      this.deps.sendEnvelope({ v: 1, type: "mac_fail" });
      this.deps.onMacFail(new AppError("ERR_PEER_MAC_FAILED", true));
      return;
    }
    this.deps.onReady(res.keys.role === "A");
    await this.flushDeferredInboundFrames();
  }

  private async flushDeferredInboundFrames(): Promise<void> {
    if (this.deferredInboundFrames.length === 0) return;
    const queued = this.deferredInboundFrames;
    this.deferredInboundFrames = [];
    for (const raw of queued) {
      await this.handleIncomingBinary(raw);
    }
  }

  async encryptSignal(sig: EncSignalPayload): Promise<string | null> {
    const cipher = this.getCipher();
    if (!cipher) return null;
    const raw = TEXT_ENCODER.encode(JSON.stringify(sig));
    const frame = await cipher.encryptFrame(FrameType.EncSignal, 0, 0, ZERO_FILE_ID, raw);
    return encodeBase64(frame);
  }

  async handleIncomingBinary(rawFrame: Uint8Array): Promise<void> {
    const cipher = this.getCipher();
    if (!cipher || !this.handshake?.isConfirmed()) {
      if (this.handshake && this.deferredInboundFrames.length < MAX_DEFERRED_INBOUND_FRAMES) {
        this.deferredInboundFrames.push(rawFrame);
      }
      return;
    }
    const decoded = await cipher.decryptFrame(rawFrame);
    if (decoded.type === FrameType.EncSignal) {
      const sig = JSON.parse(TEXT_DECODER.decode(decoded.plaintext)) as EncSignalPayload;
      await this.deps.onRemoteSignal(sig);
      return;
    }
    await this.deps.onAppFrame(decoded.type, decoded.seq, decoded.fileId, decoded.plaintext);
  }
}
