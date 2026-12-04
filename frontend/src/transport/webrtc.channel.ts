import { appConfig } from "@/config/app.config";
import { AppError } from "@/errors/appError";
import { logger } from "@/logger/logger";
import type { TransportChannel } from "@/transport/channel.interface";
import type { EncSignalPayload } from "@/types/protocol";

export interface WebRTCChannelCallbacks {
  onEncryptedSignal: (signal: EncSignalPayload) => Promise<void>;
  onBinaryFrame: (frame: Uint8Array) => void;
  onOpen: () => void;
  onClose: () => void;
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

  constructor(
    iceServers: RTCIceServer[],
    private readonly isInitiator: boolean,
    private readonly callbacks: WebRTCChannelCallbacks,
  ) {
    this.pc = new RTCPeerConnection({ iceServers });

    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        void this.callbacks.onEncryptedSignal({
          kind: "ice",
          candidate: event.candidate.toJSON(),
        });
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
      const channel = this.pc.createDataChannel("livedrop", { ordered: true });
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

  maxFrameBytes(): number {
    return this.effectiveMaxFrameBytes;
  }

  isOpen(): boolean {
    return !this.closed && this.dc !== null && this.dc.readyState === "open";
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
        const onLow = (): void => {
          cleanup();
          resolve();
        };
        const onClose = (): void => {
          cleanup();
          reject(new AppError("ERR_NETWORK_FAILED", true));
        };
        const cleanup = (): void => {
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
    try {
      this.dc?.close();
    } catch {}
    try {
      this.pc.close();
    } catch {}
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
      await this.pc.addIceCandidate(new RTCIceCandidate(c));
    }
  }
}
