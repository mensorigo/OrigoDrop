import { appConfig } from "@/config/app.config";
import { transportConfig } from "@/config/transport.config";
import { logger } from "@/logger/logger";
import type { TransportChannel } from "@/transport/channel.interface";
import { WebRTCChannel } from "@/transport/webrtc.channel";
import { WSSRelayChannel } from "@/transport/wss.channel";
import type { EncSignalPayload, TransportState } from "@/types/protocol";

interface NetworkInfoLike {
  addEventListener?: (type: "change", listener: () => void) => void;
  removeEventListener?: (type: "change", listener: () => void) => void;
}

export interface CoordinatorCallbacks {
  onStateChange: (state: TransportState) => void;
  onEncryptedSignal: (signal: EncSignalPayload) => Promise<void>;
  onBinaryFrame: (frame: Uint8Array) => void;
}

export class TransportCoordinator {
  private p2p: WebRTCChannel | null = null;
  private relay: WSSRelayChannel | null = null;
  private state: TransportState = "probing_p2p";
  private isInitiator = false;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private iceRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private iceStableTimer: ReturnType<typeof setTimeout> | null = null;
  private iceRestartCount = 0;
  private lastIceRestartAt = 0;
  private iceRestartInFlight = false;
  private networkChangeHandler: (() => void) | null = null;

  constructor(
    private readonly relayEnabled: boolean,
    private readonly callbacks: CoordinatorCallbacks,
    private readonly iceRestartEnabled = appConfig.iceRestartEnabled,
  ) {}

  start(
    ws: WebSocket,
    iceServers: RTCIceServer[],
    isInitiator: boolean,
    instantRelay = false,
  ): void {
    this.stop();
    this.isInitiator = isInitiator;
    this.iceRestartCount = 0;
    this.lastIceRestartAt = 0;
    this.iceRestartInFlight = false;
    this.relay = new WSSRelayChannel(ws);
    const startWithRelay = instantRelay && this.relayEnabled && this.relay.isOpen();
    this.setState(startWithRelay ? "relay_connected" : "probing_p2p");

    this.p2p = new WebRTCChannel(iceServers, isInitiator, {
      onEncryptedSignal: this.callbacks.onEncryptedSignal,
      onBinaryFrame: this.callbacks.onBinaryFrame,
      onOpen: () => {
        this.clearProbeTimer();
        this.clearIceRestartTimer();
        this.clearIceStableTimer();
        this.iceRestartCount = 0;
        this.lastIceRestartAt = 0;
        this.setState("p2p_connected");
      },
      onClose: () => {
        this.clearIceRestartTimer();
        this.clearIceStableTimer();
        if (this.state === "p2p_connected") {
          this.degradeToRelayOrDisconnect();
        }
      },
      onIceDisconnected: () => {
        this.clearIceStableTimer();
        this.scheduleIceRestart(transportConfig.iceRestartDebounceMs);
      },
      onIceFailed: () => {
        this.clearIceStableTimer();
        if (this.state === "p2p_connected") {
          this.degradeToRelayOrDisconnect();
        }
        this.scheduleIceRestart(transportConfig.iceRestartDebounceMs);
      },
      onIceConnected: () => {
        this.clearIceRestartTimer();
        if (this.p2p?.isOpen() && this.state === "relay_connected") {
          this.setState("p2p_connected");
        }
        if (this.iceRestartCount > 0 || this.lastIceRestartAt > 0) {
          this.clearIceStableTimer();
          this.iceStableTimer = setTimeout(() => {
            this.iceStableTimer = null;
            this.iceRestartCount = 0;
            this.lastIceRestartAt = 0;
          }, transportConfig.iceStableResetMs);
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

    this.attachNetworkListeners();

    if (isInitiator) {
      void this.p2p.startOffer().catch((err) => {
        logger.warn("start offer failed", { err });
      });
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
    this.clearIceRestartTimer();
    this.clearIceStableTimer();
    this.detachNetworkListeners();
    this.p2p?.close();
    this.p2p = null;
    this.relay = null;
    this.isInitiator = false;
    this.iceRestartCount = 0;
    this.lastIceRestartAt = 0;
    this.iceRestartInFlight = false;
    this.setState("disconnected");
  }

  private degradeToRelayOrDisconnect(): void {
    if (this.relayEnabled && this.relay?.isOpen()) {
      this.setState("relay_connected");
    } else {
      this.setState("disconnected");
    }
  }

  private scheduleIceRestart(delayMs: number): void {
    if (!this.iceRestartEnabled || !this.isInitiator || !this.p2p || !this.p2p.canRestartIce()) {
      return;
    }
    if (!this.relay?.isOpen()) {
      return;
    }
    if (
      this.iceRestartInFlight ||
      this.iceRestartCount >= transportConfig.maxIceRestarts ||
      this.iceRestartTimer !== null
    ) {
      return;
    }
    const elapsedSinceLast = Date.now() - this.lastIceRestartAt;
    const waitMs =
      this.lastIceRestartAt > 0 && elapsedSinceLast < transportConfig.iceRestartCooldownMs
        ? Math.max(delayMs, transportConfig.iceRestartCooldownMs - elapsedSinceLast)
        : delayMs;

    this.iceRestartTimer = setTimeout(() => {
      this.iceRestartTimer = null;
      if (
        !this.iceRestartEnabled ||
        !this.isInitiator ||
        !this.p2p ||
        !this.p2p.canRestartIce() ||
        !this.relay?.isOpen() ||
        this.iceRestartInFlight ||
        this.iceRestartCount >= transportConfig.maxIceRestarts
      ) {
        return;
      }
      const p2p = this.p2p;
      this.iceRestartInFlight = true;
      void p2p
        .restartIce()
        .then((sent) => {
          if (this.p2p !== p2p) return;
          if (sent) {
            this.iceRestartCount += 1;
            this.lastIceRestartAt = Date.now();
            logger.info("triggering ice restart", { attempt: this.iceRestartCount });
          }
        })
        .catch((err) => {
          logger.warn("ice restart failed", { err });
        })
        .finally(() => {
          this.iceRestartInFlight = false;
        });
    }, waitMs);
  }

  private attachNetworkListeners(): void {
    if (typeof window === "undefined") return;
    const onNetworkChange = () => {
      if (this.relay?.isOpen() && this.p2p?.canRestartIce()) {
        this.scheduleIceRestart(transportConfig.iceRestartDebounceMs);
      }
    };
    this.networkChangeHandler = onNetworkChange;
    window.addEventListener("online", onNetworkChange);
    const conn = (navigator as Navigator & { connection?: NetworkInfoLike }).connection;
    conn?.addEventListener?.("change", onNetworkChange);
  }

  private detachNetworkListeners(): void {
    if (!this.networkChangeHandler || typeof window === "undefined") return;
    window.removeEventListener("online", this.networkChangeHandler);
    const conn = (navigator as Navigator & { connection?: NetworkInfoLike }).connection;
    conn?.removeEventListener?.("change", this.networkChangeHandler);
    this.networkChangeHandler = null;
  }

  private clearProbeTimer(): void {
    if (this.probeTimer !== null) {
      clearTimeout(this.probeTimer);
      this.probeTimer = null;
    }
  }

  private clearIceRestartTimer(): void {
    if (this.iceRestartTimer !== null) {
      clearTimeout(this.iceRestartTimer);
      this.iceRestartTimer = null;
    }
  }

  private clearIceStableTimer(): void {
    if (this.iceStableTimer !== null) {
      clearTimeout(this.iceStableTimer);
      this.iceStableTimer = null;
    }
  }

  private setState(next: TransportState): void {
    this.state = next;
    this.callbacks.onStateChange(next);
  }
}
