import { appConfig } from "@/config/app.config";
import type { SessionCipher } from "@/crypto/cipher";
import { decodeBase64 } from "@/crypto/crockford";
import { AppError, toErrorCode } from "@/errors/appError";
import type { ErrorCode } from "@/types/error";
import type { DerivedIdentity } from "@/types/identity";
import type { TransportChannel } from "@/transport/channel.interface";
import { createReconnectService, type ReconnectService } from "@/transport/reconnectService";
import {
  decideSocketCloseAction,
  decideTransportDropAction,
} from "@/transport/roomDisconnectPolicy";
import { fetchRuntimeTransportConfig, RoomSignalClient } from "@/transport/roomSignalClient";
import { RoomTransportRunner } from "@/transport/roomTransportRunner";
import { SessionHandshakeController } from "@/transport/sessionHandshakeController";
import type { FrameType, RoomState, SignalEnvelope, TransportState } from "@/types/protocol";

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
  onTransferSuspend?: () => void;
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
  private readonly handshakeCtrl: SessionHandshakeController;
  private readonly transportRunner: RoomTransportRunner;
  private abortCtrl: AbortController | null = null;
  private derived: DerivedIdentity | null = null;
  private slot: "host" | "guest" | null = null;
  private resumeToken: string | null = null;
  private iceServers: RTCIceServer[] = [];
  private relayEnabled = true;
  private iceRestartEnabled = appConfig.iceRestartEnabled;
  private roomState: RoomState = "idle";
  private joinedReceived = false;
  private wasPairedSession = false;
  private peerReconnecting = false;
  private restoredSession = false;

  constructor(
    private readonly callbacks: RoomSessionCallbacks,
    reconnectService?: ReconnectService,
  ) {
    this.reconnect =
      reconnectService ??
      createReconnectService({ enabled: appConfig.reconnectEnabled, graceMs: 20_000 });
    this.transportRunner = new RoomTransportRunner({
      onStateChange: (next) => {
        if (this.peerReconnecting && next !== "p2p_connected") {
          this.peerReconnecting = false;
          this.suspendActiveTransport();
          this.setRoomState("reconnecting");
          return;
        }
        this.callbacks.onTransportStateChange(next);
      },
      onUnexpectedDrop: (wsOpen) => this.handleTransportDrop(wsOpen),
      onEncryptedSignal: async (sig) => {
        const ws = this.signalClient.socket();
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const encoded = await this.handshakeCtrl.encryptSignal(sig);
        if (encoded) this.signalClient.sendEnvelope({ v: 1, type: "enc_signal", frame: encoded });
      },
      onBinaryFrame: (frame) => {
        this.signalClient.enqueue(
          () => this.handshakeCtrl.handleIncomingBinary(frame),
          (err) => this.callbacks.onError(err),
        );
      },
    });
    this.handshakeCtrl = new SessionHandshakeController({
      sendEnvelope: (env) => this.signalClient.sendEnvelope(env),
      onSasCodeChange: (sas) => this.callbacks.onSasCodeChange(sas),
      onProtocolMismatch: () => {
        this.reconnect.markIntentionalClose();
        this.callbacks.onDissolved("ERR_PROTOCOL_MISMATCH");
      },
      onMacFail: (err) => this.callbacks.onError(err),
      onReady: (isInitiator) => {
        this.setRoomState("ready");
        const ws = this.signalClient.socket();
        if (ws && this.getCipher()) {
          this.transportRunner.start(
            ws,
            this.iceServers,
            isInitiator,
            this.relayEnabled,
            this.iceRestartEnabled,
            this.restoredSession,
          );
        }
      },
      onRemoteSignal: (sig) => this.transportRunner.handleRemoteSignal(sig),
      onAppFrame: (type, seq, fileIdBytes, plaintext) =>
        this.callbacks.onAppFrame(type, seq, fileIdBytes, plaintext),
    });
  }

  activeChannel(): TransportChannel | null {
    return this.transportRunner.activeChannel();
  }

  getCipher(): SessionCipher | null {
    return this.handshakeCtrl.getCipher();
  }

  isP2PActive(): boolean {
    return this.transportRunner.isP2PActive();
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
    this.transportRunner.stop();
    this.signalClient.close(1000);
    this.handshakeCtrl.destroy();
    this.derived = null;
    this.slot = null;
    this.resumeToken = null;
    this.joinedReceived = false;
    this.wasPairedSession = false;
    this.peerReconnecting = false;
    this.restoredSession = false;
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
    const runtimeCfg = await fetchRuntimeTransportConfig(signal, Boolean(resume));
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
      this.restoredSession = resume.wasPaired;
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

    this.handshakeCtrl.init(derived.psk);
    const resume =
      isResume && this.slot && this.resumeToken
        ? { slot: this.slot, token: this.resumeToken }
        : null;

    this.signalClient.open(derived.roomId, resume, signal, {
      onEnvelope: (msg) => this.processEnvelope(msg),
      onBinary: (data) => this.handshakeCtrl.handleIncomingBinary(data),
      onSocketError: () => {
        if (!this.wasPairedSession && this.joinedReceived && !this.isP2PActive()) {
          this.callbacks.onError(new AppError("ERR_NETWORK_FAILED", true));
        }
      },
      onSocketClose: (ev) => this.handleSocketClose(ev),
      onJoinTimeout: () => {
        if (!this.joinedReceived) this.callbacks.onDissolved("ERR_CONN_INTERRUPTED");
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
        if (msg.peerCount === 2) this.wasPairedSession = true;
        if (msg.restored && this.wasPairedSession) this.restoredSession = true;
        this.emitResumeCredentials();
        if (msg.peerCount === 2) await this.beginHandshake();
        else if (msg.restored && this.wasPairedSession) this.setRoomState("reconnecting");
        else this.setRoomState("waiting_peer");
        break;
      case "peer_joined":
        this.wasPairedSession = true;
        this.peerReconnecting = false;
        if (msg.restored) this.restoredSession = true;
        this.emitResumeCredentials();
        if (this.roomState !== "negotiating_key") {
          this.transportRunner.stop();
          this.handshakeCtrl.reset();
        }
        await this.beginHandshake();
        break;
      case "peer_reconnecting":
        this.peerReconnecting = true;
        if (!this.isP2PActive()) {
          this.suspendActiveTransport();
          this.setRoomState("reconnecting");
        }
        break;
      case "peer_left":
      case "room_reset":
        this.resetCryptoState();
        break;
      case "ecdh_pub":
        if (
          this.roomState !== "joining" &&
          this.roomState !== "waiting_peer" &&
          this.roomState !== "negotiating_key" &&
          this.roomState !== "reconnecting"
        ) {
          break;
        }
        this.wasPairedSession = true;
        this.setRoomState("negotiating_key");
        await this.handshakeCtrl.handlePeerPub(msg.pub, msg.proto);
        break;
      case "key_confirm":
        await this.handshakeCtrl.handleKeyConfirm(msg.mac);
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
        await this.handshakeCtrl.handleIncomingBinary(decodeBase64(msg.frame));
        break;
    }
  }

  private emitResumeCredentials(): void {
    if (this.reconnect.isEnabled() && this.slot && this.resumeToken) {
      this.callbacks.onResumeCredentials?.({
        slot: this.slot,
        resumeToken: this.resumeToken,
        wasPaired: this.wasPairedSession,
      });
    } else {
      this.callbacks.onResumeCredentials?.(null);
    }
  }

  private async beginHandshake(): Promise<void> {
    this.setRoomState("negotiating_key");
    await this.handshakeCtrl.begin();
  }

  private tryScheduleReconnect(): boolean {
    this.suspendActiveTransport();
    const scheduled = this.reconnect.schedule(
      () => this.openSocket(true),
      () => this.callbacks.onDissolved("ERR_CONN_INTERRUPTED"),
    );
    if (scheduled) this.setRoomState("reconnecting");
    return scheduled;
  }

  private handleTransportDrop(wsOpen: boolean): void {
    const action = decideTransportDropAction({
      wasPaired: this.wasPairedSession,
      roomState: this.roomState,
      peerReconnecting: this.peerReconnecting,
      wsOpen,
    });
    if (action.kind === "ignore") return;
    if (action.kind === "wait_peer_reconnect") {
      this.suspendActiveTransport();
      this.setRoomState("reconnecting");
      return;
    }
    if (action.kind === "try_reconnect") {
      if (!this.tryScheduleReconnect()) this.callbacks.onDissolved("ERR_CONN_INTERRUPTED");
      return;
    }
    this.callbacks.onDissolved(action.code);
  }

  private handleSocketClose(ev: CloseEvent): void {
    const action = decideSocketCloseAction(ev, {
      p2pActive: this.isP2PActive(),
      wasPaired: this.wasPairedSession,
      hasResumeCreds: Boolean(this.slot && this.resumeToken),
      joinedReceived: this.joinedReceived,
    });
    if (action.kind === "ignore") return;
    if (action.kind === "dissolve") {
      if (action.resetReconnect) this.reconnect.reset();
      this.callbacks.onDissolved(action.code);
      return;
    }
    if (action.kind === "try_reconnect") {
      if (this.tryScheduleReconnect()) return;
      this.callbacks.onDissolved("ERR_CONN_INTERRUPTED");
      return;
    }
    this.resetCryptoState();
    this.setRoomState("closed");
  }

  private suspendActiveTransport(): void {
    if (this.callbacks.onTransferSuspend) this.callbacks.onTransferSuspend();
    else this.callbacks.onTransferAbort?.();
    this.transportRunner.stop();
    this.handshakeCtrl.reset();
    this.callbacks.onTransportStateChange("disconnected");
  }

  private resetCryptoState(): void {
    this.transportRunner.stop();
    this.handshakeCtrl.reset();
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
