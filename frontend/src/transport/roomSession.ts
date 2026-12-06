import { appConfig } from "@/config/app.config";
import { SessionCipher, ZERO_FILE_ID } from "@/crypto/cipher";
import { decodeBase64, encodeBase64 } from "@/crypto/crockford";
import { EcdhHandshake } from "@/crypto/ecdhHandshake";
import { AppError, toErrorCode } from "@/errors/appError";
import type { ErrorCode } from "@/types/error";
import type { DerivedIdentity } from "@/types/identity";
import type { TransportChannel } from "@/transport/channel.interface";
import { TransportCoordinator } from "@/transport/coordinator";
import { createReconnectService, type ReconnectService } from "@/transport/reconnectService";
import {
  fetchRuntimeTransportConfig,
  resolveCloseErrorCode,
  RoomSignalClient,
} from "@/transport/roomSignalClient";
import {
  FrameType,
  PROTOCOL_VERSION,
  type EncSignalPayload,
  type RoomState,
  type SignalEnvelope,
  type TransportState,
} from "@/types/protocol";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export interface RoomResumeRequest {
  slot: "host" | "guest";
  token: string;
  wasPaired: boolean;
}

export interface RoomSessionCallbacks {
  onRoomStateChange: (next: RoomState) => void;
  onTransportStateChange: (next: TransportState) => void;
  onSasCodeChange: (sas: string | null) => void;
  onVerifySyncedChange: (synced: boolean) => void;
  onManualSasChange?: (enabled: boolean) => void;
  onError: (err: AppError) => void;
  onTransferAbort?: () => void;
  onDissolved: (code: ErrorCode) => void;
  onResumeCredentials?: (
    creds: { slot: "host" | "guest"; resumeToken: string; wasPaired: boolean } | null,
  ) => void;
  onAppFrame: (
    type: FrameType,
    seq: number,
    fileIdBytes: Uint8Array,
    plaintext: Uint8Array,
  ) => Promise<void>;
}

export class RoomSession {
  private readonly signalClient = new RoomSignalClient();
  private readonly reconnect: ReconnectService;
  private abortCtrl: AbortController | null = null;
  private handshake: EcdhHandshake | null = null;
  private coordinator: TransportCoordinator | null = null;
  private derived: DerivedIdentity | null = null;
  private slot: "host" | "guest" | null = null;
  private resumeToken: string | null = null;
  private iceServers: RTCIceServer[] = [];
  private relayEnabled = true;
  private iceRestartEnabled = appConfig.iceRestartEnabled;
  private roomState: RoomState = "idle";
  private joinedReceived = false;
  private wasPairedSession = false;

  constructor(
    private readonly callbacks: RoomSessionCallbacks,
    reconnectService?: ReconnectService,
  ) {
    this.reconnect =
      reconnectService ??
      createReconnectService({
        enabled: appConfig.reconnectEnabled,
        graceMs: 20_000,
      });
  }

  activeChannel(): TransportChannel | null {
    return this.coordinator?.activeChannel() ?? null;
  }

  getCipher(): SessionCipher | null {
    return this.handshake?.getCipher() ?? null;
  }

  isP2PActive(): boolean {
    return this.coordinator?.isP2PActive() ?? false;
  }

  isReconnectEnabled(): boolean {
    return this.reconnect.isEnabled();
  }

  signalVerifyReady(): void {
    this.signalClient.sendEnvelope({ v: 1, type: "verify_ready" });
  }

  sendLeave(): void {
    this.reconnect.markIntentionalClose();
    this.callbacks.onResumeCredentials?.(null);
    this.signalClient.sendEnvelope({ v: 1, type: "leave_room" });
  }

  sendKickReset(): void {
    this.reconnect.markIntentionalClose();
    this.signalClient.sendEnvelope({ v: 1, type: "kick_reset" });
  }

  sendHandshakeTimeout(): void {
    this.reconnect.markIntentionalClose();
    this.signalClient.sendEnvelope({ v: 1, type: "handshake_timeout" });
  }

  destroy(): void {
    this.reconnect.reset();
    this.abortCtrl?.abort();
    this.abortCtrl = null;
    this.stopCoordinator();
    this.signalClient.close(1000);
    this.handshake?.reset();
    this.handshake = null;
    this.derived = null;
    this.slot = null;
    this.resumeToken = null;
    this.joinedReceived = false;
    this.wasPairedSession = false;
    this.roomState = "idle";
  }

  async connect(derived: DerivedIdentity, resume?: RoomResumeRequest): Promise<boolean> {
    this.destroy();
    const abortCtrl = new AbortController();
    this.abortCtrl = abortCtrl;
    const signal = abortCtrl.signal;
    this.derived = derived;
    this.reconnect.clearIntentionalClose();

    this.setRoomState("joining");
    const runtimeCfg = await fetchRuntimeTransportConfig(signal);
    if (signal.aborted) return false;

    this.iceServers = runtimeCfg.iceServers;
    this.relayEnabled = runtimeCfg.relayEnabled;
    this.iceRestartEnabled = appConfig.iceRestartEnabled && runtimeCfg.iceRestartEnabled;
    this.callbacks.onManualSasChange?.(appConfig.manualSasEnabled || runtimeCfg.manualSasEnabled);
    this.reconnect.configure({
      enabled: appConfig.reconnectEnabled && runtimeCfg.reconnectEnabled,
      graceMs: runtimeCfg.reconnectGraceMs,
    });

    if (resume) {
      if (!this.reconnect.isEnabled()) {
        this.callbacks.onResumeCredentials?.(null);
        this.destroy();
        return false;
      }
      this.slot = resume.slot;
      this.resumeToken = resume.token;
      this.wasPairedSession = resume.wasPaired;
      this.openSocket(true);
      return true;
    }

    this.openSocket(false);
    return true;
  }

  private openSocket(isResume: boolean): void {
    const derived = this.derived;
    const signal = this.abortCtrl?.signal;
    if (!derived || !signal || signal.aborted) return;

    this.handshake = new EcdhHandshake(derived.psk);
    const resume =
      isResume && this.slot && this.resumeToken
        ? { slot: this.slot, token: this.resumeToken }
        : null;

    this.signalClient.open(derived.roomId, resume, signal, {
      onEnvelope: (msg) => this.processEnvelope(msg),
      onBinary: (data) => this.handleIncomingBinary(data),
      onSocketError: () => {
        if (!this.wasPairedSession && this.joinedReceived && !this.isP2PActive()) {
          this.callbacks.onError(new AppError("ERR_NETWORK_FAILED", true));
        }
      },
      onSocketClose: (ev) => this.handleSocketClose(ev),
      onJoinTimeout: () => {
        if (!this.joinedReceived) {
          this.callbacks.onDissolved("ERR_CONN_INTERRUPTED");
        }
      },
      onUnhandledError: (err) => this.callbacks.onError(err),
    });
  }

  private async processEnvelope(msg: SignalEnvelope): Promise<void> {
    switch (msg.type) {
      case "ping":
        this.signalClient.sendEnvelope({ v: 1, type: "pong" });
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
        this.signalClient.clearJoinTimer();
        this.reconnect.onConnected();
        this.slot = msg.role;
        this.resumeToken = msg.resumeToken ?? null;
        if (msg.peerCount === 2) {
          this.wasPairedSession = true;
        }
        if (this.reconnect.isEnabled() && this.slot && this.resumeToken) {
          this.callbacks.onResumeCredentials?.({
            slot: this.slot,
            resumeToken: this.resumeToken,
            wasPaired: this.wasPairedSession,
          });
        } else {
          this.callbacks.onResumeCredentials?.(null);
        }
        if (msg.peerCount === 2) {
          await this.beginHandshake();
        } else if (msg.restored && this.wasPairedSession) {
          this.setRoomState("reconnecting");
        } else {
          this.setRoomState("waiting_peer");
        }
        break;
      case "peer_joined":
        this.wasPairedSession = true;
        if (this.reconnect.isEnabled() && this.slot && this.resumeToken) {
          this.callbacks.onResumeCredentials?.({
            slot: this.slot,
            resumeToken: this.resumeToken,
            wasPaired: true,
          });
        }
        if (msg.restored) {
          this.stopCoordinator();
          this.handshake?.reset();
        }
        await this.beginHandshake();
        break;
      case "peer_reconnecting":
        this.suspendActiveTransport();
        this.setRoomState("reconnecting");
        break;
      case "peer_left":
      case "room_reset":
        this.resetCryptoState();
        break;
      case "ecdh_pub":
        await this.handlePeerPub(msg.pub, msg.proto);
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
      this.signalClient.sendEnvelope({
        v: 1,
        type: "ecdh_pub",
        pub,
        proto: PROTOCOL_VERSION,
      });
    });
  }

  private async handlePeerPub(pubBase64: string, peerProto?: number): Promise<void> {
    if (!this.handshake) return;
    if (
      this.roomState !== "joining" &&
      this.roomState !== "waiting_peer" &&
      this.roomState !== "negotiating_key"
    ) {
      return;
    }
    if (peerProto !== PROTOCOL_VERSION) {
      this.reconnect.markIntentionalClose();
      this.callbacks.onDissolved("ERR_PROTOCOL_MISMATCH");
      return;
    }
    this.wasPairedSession = true;
    await this.beginHandshake();
    const accepted = await this.handshake.acceptPeerPub(pubBase64);
    if (!accepted) return;
    this.callbacks.onSasCodeChange(accepted.sasCode);
    this.signalClient.sendEnvelope({ v: 1, type: "key_confirm", mac: accepted.macBase64 });
  }

  private async handleKeyConfirm(macBase64: string): Promise<void> {
    if (!this.handshake) return;
    const res = await this.handshake.confirmPeerMac(macBase64);
    if (res.alreadyConfirmed) return;
    if (!res.ok || !res.keys) {
      this.signalClient.sendEnvelope({ v: 1, type: "mac_fail" });
      this.callbacks.onError(new AppError("ERR_PEER_MAC_FAILED", true));
      return;
    }
    this.setRoomState("ready");
    this.startTransport(res.keys.role === "A");
  }

  private startTransport(isInitiator: boolean): void {
    const ws = this.signalClient.socket();
    if (!ws || !this.getCipher()) return;
    let hadActiveTransport = false;
    const coord = new TransportCoordinator(
      this.relayEnabled,
      {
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
            if (ws.readyState !== WebSocket.OPEN) {
              this.suspendActiveTransport();
              const scheduled = this.reconnect.schedule(
                () => this.openSocket(true),
                () => this.callbacks.onDissolved("ERR_CONN_INTERRUPTED"),
              );
              if (scheduled) {
                this.setRoomState("reconnecting");
                return;
              }
              this.callbacks.onDissolved("ERR_CONN_INTERRUPTED");
              return;
            }
            this.callbacks.onDissolved("ERR_ROOM_DISSOLVED");
          }
        },
        onEncryptedSignal: async (sig) => {
          const cipher = this.getCipher();
          if (!cipher || ws.readyState !== WebSocket.OPEN) return;
          const raw = TEXT_ENCODER.encode(JSON.stringify(sig));
          const frame = await cipher.encryptFrame(FrameType.EncSignal, 0, 0, ZERO_FILE_ID, raw);
          this.signalClient.sendEnvelope({ v: 1, type: "enc_signal", frame: encodeBase64(frame) });
        },
        onBinaryFrame: (frame) => {
          this.signalClient.enqueue(
            () => this.handleIncomingBinary(frame),
            (err) => this.callbacks.onError(err),
          );
        },
      },
      this.iceRestartEnabled,
    );
    this.coordinator = coord;
    coord.start(ws, this.iceServers, isInitiator);
  }

  private async handleIncomingBinary(rawFrame: Uint8Array): Promise<void> {
    const cipher = this.getCipher();
    if (!cipher) return;
    const decoded = await cipher.decryptFrame(rawFrame);
    if (decoded.type === FrameType.EncSignal) {
      if (!this.handshake?.isConfirmed()) return;
      const sig = JSON.parse(TEXT_DECODER.decode(decoded.plaintext)) as EncSignalPayload;
      await this.coordinator?.handleRemoteSignal(sig);
      return;
    }
    if (!this.handshake?.isConfirmed()) return;
    await this.callbacks.onAppFrame(decoded.type, decoded.seq, decoded.fileId, decoded.plaintext);
  }

  private handleSocketClose(ev: CloseEvent): void {
    const mappedCode = resolveCloseErrorCode(ev);
    if (mappedCode) {
      this.reconnect.reset();
      this.callbacks.onDissolved(mappedCode);
      return;
    }
    if (this.isP2PActive() && ev.code < 4000) {
      return;
    }
    if (this.wasPairedSession && ev.code !== 1000 && ev.code !== 1001 && ev.code < 4000) {
      this.suspendActiveTransport();
      const scheduled = this.reconnect.schedule(
        () => this.openSocket(true),
        () => this.callbacks.onDissolved("ERR_CONN_INTERRUPTED"),
      );
      if (scheduled) {
        this.setRoomState("reconnecting");
        return;
      }
    }
    if (this.wasPairedSession || !this.joinedReceived) {
      this.reconnect.reset();
      const code = ev.code >= 4000 ? toErrorCode(ev.reason || "ERR_UNKNOWN") : "ERR_CONN_INTERRUPTED";
      this.callbacks.onDissolved(code);
      return;
    }
    if (ev.code >= 4000) {
      this.reconnect.reset();
      this.callbacks.onError(new AppError(toErrorCode(ev.reason || "ERR_UNKNOWN"), false));
      this.setRoomState("error");
    } else if (this.roomState !== "error") {
      this.setRoomState("closed");
    }
  }

  private suspendActiveTransport(): void {
    this.callbacks.onTransferAbort?.();
    this.stopCoordinator();
    this.handshake?.reset();
    this.callbacks.onTransportStateChange("disconnected");
  }

  private stopCoordinator(): void {
    const coord = this.coordinator;
    this.coordinator = null;
    coord?.stop();
  }

  private resetCryptoState(): void {
    this.stopCoordinator();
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
}
