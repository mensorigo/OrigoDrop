import { appConfig } from "@/config/app.config";
import { transportConfig } from "@/config/transport.config";
import { AppError } from "@/errors/appError";
import { logger } from "@/logger/logger";
import type { TransportChannel } from "@/transport/channel.interface";
import type { EncSignalPayload } from "@/types/protocol";

export interface WebRTCChannelCallbacks {
  onEncryptedSignal: (signal: EncSignalPayload) => Promise<void>;
  onBinaryFrame: (frame: Uint8Array) => void;
  onOpen: () => void;
  onClose: () => void;
  onIceDisconnected?: () => void;
  onIceFailed?: () => void;
  onIceConnected?: () => void;
}

export class WebRTCChannel implements TransportChannel {
  readonly kind = "p2p" as const;
  private readonly pc: RTCPeerConnection;
  private dc: RTCDataChannel | null = null;
  private effectiveChunkBytes = appConfig.p2pChunkBytes;
  private effectiveMaxFrameBytes = 180 * 1024;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private remoteDescSet = false;
  private closed = false;
  private restartRollbackTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    iceServers: RTCIceServer[],
    private readonly isInitiator: boolean,
    private readonly callbacks: WebRTCChannelCallbacks,
  ) {
    this.pc = new RTCPeerConnection({ iceServers });

    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        void this.callbacks
          .onEncryptedSignal({
            kind: "ice",
            candidate: event.candidate.toJSON(),
          })
          .catch((err) => {
            logger.debug("send ice candidate failed", { err });
          });
      }
    };

    this.pc.oniceconnectionstatechange = () => {
      logger.debug("webrtc ice state", { state: this.pc.iceConnectionState });
      if (this.pc.iceConnectionState === "disconnected") {
        this.callbacks.onIceDisconnected?.();
      } else if (this.pc.iceConnectionState === "failed") {
        this.callbacks.onIceFailed?.();
      } else if (
        this.pc.iceConnectionState === "connected" ||
        this.pc.iceConnectionState === "completed"
      ) {
        this.callbacks.onIceConnected?.();
      }
    };

    this.pc.onconnectionstatechange = () => {
      logger.debug("webrtc connection state", { state: this.pc.connectionState });
      if (
        this.pc.connectionState === "failed" ||
        this.pc.connectionState === "closed"
      ) {
        this.callbacks.onClose();
      }
    };

    if (this.isInitiator) {
      const channel = this.pc.createDataChannel("origodrop", { ordered: true });
      this.attachDataChannel(channel);
    } else {
      this.pc.ondatachannel = (event) => {
        this.attachDataChannel(event.channel);
      };
    }
  }

  async startOffer(): Promise<void> {
    if (!this.isInitiator || this.closed) {
      return;
    }
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this.callbacks.onEncryptedSignal({ kind: "offer", sdp: offer });
  }

  canRestartIce(): boolean {
    if (this.closed || !this.isInitiator) {
      return false;
    }
    if (this.pc.signalingState !== "stable") {
      return false;
    }
    if (!this.dc || this.dc.readyState === "closing" || this.dc.readyState === "closed") {
      return false;
    }
    return (
      this.pc.iceConnectionState === "disconnected" ||
      this.pc.iceConnectionState === "failed"
    );
  }

  async restartIce(): Promise<boolean> {
    if (!this.canRestartIce()) {
      return false;
    }
    this.clearRestartRollbackTimer();
    const offer = await this.pc.createOffer({ iceRestart: true });
    await this.pc.setLocalDescription(offer);
    try {
      await this.callbacks.onEncryptedSignal({ kind: "offer", sdp: offer });
    } catch (err) {
      if (!this.closed && this.pc.signalingState === "have-local-offer") {
        await this.pc.setLocalDescription({ type: "rollback" }).catch((rbErr) => {
          logger.warn("ice restart rollback failed", { err: rbErr });
        });
      }
      throw err;
    }
    this.restartRollbackTimer = setTimeout(() => {
      this.restartRollbackTimer = null;
      if (!this.closed && this.pc.signalingState === "have-local-offer") {
        logger.warn("ice restart answer timeout, rolling back offer");
        void this.pc.setLocalDescription({ type: "rollback" }).catch((err) => {
          logger.warn("ice restart rollback failed", { err });
        });
      }
    }, transportConfig.iceRestartAnswerTimeoutMs);
    return true;
  }

  async handleRemoteSignal(signal: EncSignalPayload): Promise<void> {
    if (this.closed) {
      return;
    }
    if (signal.kind === "offer") {
      await this.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      this.remoteDescSet = true;
      await this.flushCandidates();
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await this.callbacks.onEncryptedSignal({ kind: "answer", sdp: answer });
      return;
    }
    if (signal.kind === "answer") {
      if (this.pc.signalingState !== "have-local-offer") {
        logger.debug("ignoring stale answer", { state: this.pc.signalingState });
        return;
      }
      this.clearRestartRollbackTimer();
      await this.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      this.remoteDescSet = true;
      await this.flushCandidates();
      return;
    }
    if (signal.kind === "ice") {
      if (this.remoteDescSet) {
        await this.pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
      } else {
        this.pendingCandidates.push(signal.candidate);
      }
    }
  }

  maxChunkBytes(): number {
    return this.effectiveChunkBytes;
  }

  isOpen(): boolean {
    return (
      !this.closed &&
      this.dc !== null &&
      this.dc.readyState === "open" &&
      this.pc.iceConnectionState !== "failed" &&
      this.pc.iceConnectionState !== "closed"
    );
  }

  async sendFrame(frame: Uint8Array): Promise<void> {
    if (!this.isOpen() || !this.dc) {
      throw new AppError("ERR_NETWORK_FAILED", true);
    }
    if (frame.byteLength > this.effectiveMaxFrameBytes) {
      throw new AppError("ERR_FRAME_TOO_LARGE", true, `Frame ${frame.byteLength} exceeds ${this.effectiveMaxFrameBytes}`);
    }
    if (this.dc.bufferedAmount > appConfig.highWaterMarkBytes) {
      await new Promise<void>((resolve, reject) => {
        const dc = this.dc;
        if (!dc || dc.readyState !== "open") {
          reject(new AppError("ERR_NETWORK_FAILED", true));
          return;
        }
        let settled = false;
        const onLow = (): void => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        };
        const onClose = (): void => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new AppError("ERR_NETWORK_FAILED", true));
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new AppError("ERR_CONN_INTERRUPTED", true, "DataChannel buffer drain timeout"));
        }, transportConfig.bufferDrainTimeoutMs);
        const cleanup = (): void => {
          clearTimeout(timer);
          dc.removeEventListener("bufferedamountlow", onLow);
          dc.removeEventListener("close", onClose);
        };
        dc.addEventListener("bufferedamountlow", onLow);
        dc.addEventListener("close", onClose);
      });
    }
    try {
      this.dc.send(frame as Uint8Array<ArrayBuffer>);
    } catch (err) {
      if (err instanceof DOMException && err.name === "InvalidStateError") {
        throw new AppError("ERR_NETWORK_FAILED", true, err.message);
      }
      if (err instanceof TypeError) {
        throw new AppError("ERR_FRAME_TOO_LARGE", true, err.message);
      }
      throw err;
    }
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.clearRestartRollbackTimer();
    try {
      this.dc?.close();
    } catch {}
    try {
      this.pc.close();
    } catch {}
  }

  private clearRestartRollbackTimer(): void {
    if (this.restartRollbackTimer !== null) {
      clearTimeout(this.restartRollbackTimer);
      this.restartRollbackTimer = null;
    }
  }

  private attachDataChannel(channel: RTCDataChannel): void {
    this.dc = channel;
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = appConfig.lowWaterMarkBytes;

    channel.onopen = () => {
      const sctpMax = this.pc.sctp?.maxMessageSize;
      if (typeof sctpMax === "number" && sctpMax > 0) {
        const safeLimit = Math.max(16 * 1024, Math.floor(sctpMax * 0.75));
        this.effectiveChunkBytes = Math.min(appConfig.p2pChunkBytes, safeLimit);
        this.effectiveMaxFrameBytes = Math.max(
          16 * 1024,
          Math.min(sctpMax - 4096, Math.floor(sctpMax * 0.9)),
        );
      }
      this.callbacks.onOpen();
    };

    channel.onclose = () => {
      this.callbacks.onClose();
    };

    channel.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        this.callbacks.onBinaryFrame(new Uint8Array(event.data));
      }
    };
  }

  private async flushCandidates(): Promise<void> {
    const queued = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const c of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch (err) {
        logger.debug("ignoring failed queued ice candidate", { err });
      }
    }
  }
}
