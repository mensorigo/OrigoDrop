import { SessionCipher, ZERO_FILE_ID } from "@/crypto/cipher";
import { decodeBase64, encodeBase64 } from "@/crypto/crockford";
import type { DerivedIdentity } from "@/crypto/derive";
import { EcdhHandshake } from "@/crypto/ecdhHandshake";
import { AppError, normalizeError, toErrorCode, type ErrorCode } from "@/errors/appError";
import type { TransportChannel } from "@/transport/channel.interface";
import { TransportCoordinator } from "@/transport/coordinator";
import {
  FrameType,
  type EncSignalPayload,
  type RoomState,
  type SignalEnvelope,
  type TransportState,
} from "@/types/protocol";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export interface RoomSessionCallbacks {
  onRoomStateChange: (next: RoomState) => void;
  onTransportStateChange: (next: TransportState) => void;
  onSasCodeChange: (sas: string | null) => void;
  onVerifySyncedChange: (synced: boolean) => void;
  onError: (err: AppError) => void;
  onTransferAbort?: () => void;
  onDissolved: (code: ErrorCode) => void;
  onAppFrame: (
    type: FrameType,
    seq: number,
    fileIdBytes: Uint8Array,
    plaintext: Uint8Array,
  ) => Promise<void>;
}

const CLOSE_REASON_CODES: Record<number, ErrorCode> = {
  4023: "ERR_KICKED",
  4024: "ERR_ROOM_DISSOLVED",
  4025: "ERR_CONN_INTERRUPTED",
};

export class RoomSession {
  private ws: WebSocket | null = null;
  private joinTimer: number | null = null;
  private abortCtrl: AbortController | null = null;
  private handshake: EcdhHandshake | null = null;
  private coordinator: TransportCoordinator | null = null;
  private iceServers: RTCIceServer[] = [];
  private relayEnabled = true;
  private roomState: RoomState = "idle";
  private joinedReceived = false;
  private wasPairedSession = false;
  private msgQueue: Promise<void> = Promise.resolve();

  constructor(private readonly callbacks: RoomSessionCallbacks) {}

  activeChannel(): TransportChannel | null {
    return this.coordinator?.activeChannel() ?? null;
  }

  getCipher(): SessionCipher | null {
    return this.handshake?.getCipher() ?? null;
  }

  isP2PActive(): boolean {
    return this.coordinator?.isP2PActive() ?? false;
  }

  signalVerifyReady(): void {
    this.sendEnvelope({ v: 1, type: "verify_ready" });
  }

  sendLeave(): void {
    this.sendEnvelope({ v: 1, type: "leave_room" });
  }

  sendKickReset(): void {
    this.sendEnvelope({ v: 1, type: "kick_reset" });
  }

  sendHandshakeTimeout(): void {
    this.sendEnvelope({ v: 1, type: "handshake_timeout" });
  }

  destroy(): void {
    this.clearJoinTimer();
    this.abortCtrl?.abort();
    this.abortCtrl = null;
    const coord = this.coordinator;
    this.coordinator = null;
    coord?.stop();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.handshake?.reset();
    this.handshake = null;
    this.joinedReceived = false;
    this.wasPairedSession = false;
    this.roomState = "idle";
  }

  async connect(derived: DerivedIdentity): Promise<void> {
    this.destroy();
    const abortCtrl = new AbortController();
    this.abortCtrl = abortCtrl;
    const signal = abortCtrl.signal;

    this.setRoomState("joining");
    await this.loadIceServers(signal);
    if (signal.aborted) return;

    this.handshake = new EcdhHandshake(derived.psk);
    this.msgQueue = Promise.resolve();

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/room/${derived.roomId}`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    this.joinTimer = window.setTimeout(() => {
      this.joinTimer = null;
      if (!this.joinedReceived && !signal.aborted) {
        this.callbacks.onDissolved("ERR_CONN_INTERRUPTED");
      }
    }, 8000);

    ws.onmessage = (event) => {
      this.msgQueue = this.msgQueue
        .then(() => this.handleMessageEvent(event, signal))
        .catch((e) => this.callbacks.onError(normalizeError(e)));
    };

    ws.onerror = () => {
      if (!this.wasPairedSession && this.joinedReceived && !this.isP2PActive()) {
        this.callbacks.onError(new AppError("ERR_NETWORK_FAILED", true));
      }
    };

    ws.onclose = (ev) => this.handleSocketClose(ev);
  }

  private async handleMessageEvent(event: MessageEvent, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    if (event.data instanceof ArrayBuffer) {
      await this.handleIncomingBinary(new Uint8Array(event.data));
      return;
    }
    const msg = JSON.parse(event.data as string) as SignalEnvelope;
    await this.processEnvelope(msg);
  }

  private async processEnvelope(msg: SignalEnvelope): Promise<void> {
    switch (msg.type) {
      case "ping":
        this.sendEnvelope({ v: 1, type: "pong" });
        break;
      case "error": {
        const code = toErrorCode(msg.code);
        this.callbacks.onError(new AppError(code, false));
        if (code === "ERR_QUOTA_EXCEEDED" || code === "ERR_RELAY_DISABLED") {
          this.callbacks.onTransferAbort?.();
        } else {
          this.setRoomState("error");
        }
        break;
      }
      case "joined":
        this.joinedReceived = true;
        this.clearJoinTimer();
        if (msg.peerCount === 2) {
          this.wasPairedSession = true;
          await this.beginHandshake();
        } else {
          this.setRoomState("waiting_peer");
        }
        break;
      case "peer_joined":
        this.wasPairedSession = true;
        await this.beginHandshake();
        break;
      case "peer_left":
      case "room_reset":
        this.resetCryptoState();
        break;
      case "ecdh_pub":
        await this.handlePeerPub(msg.pub);
        break;
      case "key_confirm":
        await this.handleKeyConfirm(msg.mac);
        break;
      case "sync_verified":
        this.callbacks.onVerifySyncedChange(true);
        break;
      case "room_interrupted":
        this.callbacks.onDissolved("ERR_CONN_INTERRUPTED");
        break;
      case "room_dissolved":
        this.callbacks.onDissolved("ERR_ROOM_DISSOLVED");
        break;
      case "enc_signal":
        await this.handleIncomingBinary(decodeBase64(msg.frame));
        break;
    }
  }

  private async beginHandshake(): Promise<void> {
    if (!this.handshake) return;
    this.setRoomState("negotiating_key");
    await this.handshake.begin((pub) => {
      this.sendEnvelope({ v: 1, type: "ecdh_pub", pub });
    });
  }

  private async handlePeerPub(pubBase64: string): Promise<void> {
    if (!this.handshake) return;
    this.wasPairedSession = true;
    await this.beginHandshake();
    const { macBase64, sasCode } = await this.handshake.acceptPeerPub(pubBase64);
    this.callbacks.onSasCodeChange(sasCode);
    this.sendEnvelope({ v: 1, type: "key_confirm", mac: macBase64 });
  }

  private async handleKeyConfirm(macBase64: string): Promise<void> {
    if (!this.handshake) return;
    const res = await this.handshake.confirmPeerMac(macBase64);
    if (res.alreadyConfirmed) return;
    if (!res.ok || !res.keys) {
      this.sendEnvelope({ v: 1, type: "mac_fail" });
      this.callbacks.onError(new AppError("ERR_PEER_MAC_FAILED", true));
      return;
    }
    this.setRoomState("ready");
    this.startTransport(res.keys.role === "A");
  }

  private startTransport(isInitiator: boolean): void {
    if (!this.ws || !this.getCipher()) return;
    const ws = this.ws;
    let hadActiveTransport = false;
    const coord = new TransportCoordinator(this.relayEnabled, {
      onStateChange: (next) => {
        this.callbacks.onTransportStateChange(next);
        if (next === "p2p_connected" || next === "relay_connected") {
          hadActiveTransport = true;
          return;
        }
        if (
          next === "disconnected" &&
          hadActiveTransport &&
          this.coordinator === coord &&
          this.wasPairedSession &&
          this.roomState === "ready"
        ) {
          this.callbacks.onDissolved("ERR_ROOM_DISSOLVED");
        }
      },
      onEncryptedSignal: async (sig) => {
        const cipher = this.getCipher();
        if (!cipher || ws.readyState !== WebSocket.OPEN) return;
        const raw = TEXT_ENCODER.encode(JSON.stringify(sig));
        const frame = await cipher.encryptFrame(FrameType.EncSignal, 0, 0, ZERO_FILE_ID, raw);
        this.sendEnvelope({ v: 1, type: "enc_signal", frame: encodeBase64(frame) });
      },
      onBinaryFrame: (frame) => {
        this.msgQueue = this.msgQueue
          .then(() => this.handleIncomingBinary(frame))
          .catch((e) => this.callbacks.onError(normalizeError(e)));
      },
    });
    this.coordinator = coord;
    coord.start(ws, this.iceServers, isInitiator);
  }

  private async handleIncomingBinary(rawFrame: Uint8Array): Promise<void> {
    const cipher = this.getCipher();
    if (!cipher) return;
    const decoded = await cipher.decryptFrame(rawFrame);
    if (decoded.type === FrameType.EncSignal) {
      const sig = JSON.parse(TEXT_DECODER.decode(decoded.plaintext)) as EncSignalPayload;
      await this.coordinator?.handleRemoteSignal(sig);
      return;
    }
    await this.callbacks.onAppFrame(decoded.type, decoded.seq, decoded.fileId, decoded.plaintext);
  }

  private handleSocketClose(ev: CloseEvent): void {
    this.clearJoinTimer();
    const mappedCode =
      CLOSE_REASON_CODES[ev.code] ??
      (ev.reason === "ERR_CONN_INTERRUPTED" ||
      ev.reason === "ERR_ROOM_DISSOLVED" ||
      ev.reason === "ERR_KICKED"
        ? (ev.reason as ErrorCode)
        : null);
    if (mappedCode) {
      this.callbacks.onDissolved(mappedCode);
      return;
    }
    if (this.isP2PActive() && ev.code < 4000) {
      return;
    }
    if (this.wasPairedSession || !this.joinedReceived) {
      const code = ev.code >= 4000 ? toErrorCode(ev.reason || "ERR_UNKNOWN") : "ERR_CONN_INTERRUPTED";
      this.callbacks.onDissolved(code);
      return;
    }
    if (ev.code >= 4000) {
      this.callbacks.onError(new AppError(toErrorCode(ev.reason || "ERR_UNKNOWN"), false));
      this.setRoomState("error");
    } else if (this.roomState !== "error") {
      this.setRoomState("closed");
    }
  }

  private resetCryptoState(): void {
    this.coordinator?.stop();
    this.handshake?.reset();
    this.callbacks.onSasCodeChange(null);
    this.callbacks.onVerifySyncedChange(false);
    this.callbacks.onTransportStateChange("disconnected");
    this.setRoomState("waiting_peer");
  }

  private setRoomState(next: RoomState): void {
    this.roomState = next;
    this.callbacks.onRoomStateChange(next);
  }

  private clearJoinTimer(): void {
    if (this.joinTimer !== null) {
      window.clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
  }

  private sendEnvelope(env: SignalEnvelope): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(env));
      } catch {
        void 0;
      }
    }
  }

  private async loadIceServers(parentSignal: AbortSignal): Promise<void> {
    const iceCtrl = new AbortController();
    const onAbort = () => iceCtrl.abort();
    parentSignal.addEventListener("abort", onAbort);
    const timer = window.setTimeout(() => iceCtrl.abort(), 2500);
    try {
      const iceRes = await fetch("/api/ice-servers", { signal: iceCtrl.signal });
      if (iceRes.ok) {
        const iceJson = (await iceRes.json()) as {
          iceServers: RTCIceServer[];
          relayEnabled: boolean;
        };
        this.iceServers = iceJson.iceServers;
        this.relayEnabled = iceJson.relayEnabled;
      }
    } catch {
      if (!parentSignal.aborted) {
        this.iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
      }
    } finally {
      window.clearTimeout(timer);
      parentSignal.removeEventListener("abort", onAbort);
    }
  }
}
