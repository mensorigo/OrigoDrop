import { appConfig } from "@/config/app.config";
import { logger } from "@/logger/logger";
import type { TransportChannel } from "@/transport/channel.interface";
import { WebRTCChannel } from "@/transport/webrtc.channel";
import { WSSRelayChannel } from "@/transport/wss.channel";
import type { EncSignalPayload, TransportState } from "@/types/protocol";

export interface CoordinatorCallbacks {
  onStateChange: (state: TransportState) => void;
  onEncryptedSignal: (signal: EncSignalPayload) => Promise<void>;
  onBinaryFrame: (frame: Uint8Array) => void;
}

export class TransportCoordinator {
  private p2p: WebRTCChannel | null = null;
  private relay: WSSRelayChannel | null = null;
  private state: TransportState = "probing_p2p";
  private probeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly relayEnabled: boolean,
    private readonly callbacks: CoordinatorCallbacks,
  ) {}

  start(ws: WebSocket, iceServers: RTCIceServer[], isInitiator: boolean): void {
    this.stop();
    this.relay = new WSSRelayChannel(ws);
    this.setState("probing_p2p");

    this.p2p = new WebRTCChannel(iceServers, isInitiator, {
      onEncryptedSignal: this.callbacks.onEncryptedSignal,
      onBinaryFrame: this.callbacks.onBinaryFrame,
      onOpen: () => {
        this.clearProbeTimer();
        this.setState("p2p_connected");
      },
      onClose: () => {
        if (this.state === "p2p_connected") {
          if (this.relayEnabled && this.relay?.isOpen()) {
            this.setState("relay_connected");
          } else {
            this.setState("disconnected");
          }
        }
      },
    });

    this.probeTimer = setTimeout(() => {
      if (this.state === "probing_p2p") {
        if (this.relayEnabled && this.relay?.isOpen()) {
          logger.info("p2p probe timeout, falling back to relay");
          this.setState("relay_connected");
        } else {
          this.setState("disconnected");
        }
      }
    }, appConfig.p2pConnectTimeoutMs);

    if (isInitiator) {
      void this.p2p.startOffer();
    }
  }

  async handleRemoteSignal(signal: EncSignalPayload): Promise<void> {
    await this.p2p?.handleRemoteSignal(signal);
  }

  activeChannel(): TransportChannel | null {
    if (this.p2p?.isOpen()) {
      return this.p2p;
    }
    if (this.relayEnabled && this.relay?.isOpen()) {
      return this.relay;
    }
    return null;
  }

  isP2PActive(): boolean {
    return this.p2p?.isOpen() ?? false;
  }

  stop(): void {
    this.clearProbeTimer();
    this.p2p?.close();
    this.p2p = null;
    this.relay = null;
    this.setState("disconnected");
  }

  private clearProbeTimer(): void {
    if (this.probeTimer !== null) {
      clearTimeout(this.probeTimer);
      this.probeTimer = null;
    }
  }

  private setState(next: TransportState): void {
    this.state = next;
    this.callbacks.onStateChange(next);
  }
}
