import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appConfig } from "@/config/app.config";
import { TransportCoordinator } from "@/transport/coordinator";
import type { TransportState } from "@/types/protocol";

interface MockP2PCallbacks {
  onOpen: () => void;
  onClose: () => void;
  onIceDisconnected?: () => void;
  onIceFailed?: () => void;
  onIceConnected?: () => void;
}

let mockP2PInstance: {
  open: boolean;
  iceState: RTCIceConnectionState;
  dcClosed: boolean;
  signalingStable: boolean;
  isInitiator: boolean;
  restartCount: number;
  callbacks: MockP2PCallbacks;
  triggerOpen: () => void;
  triggerClose: () => void;
  triggerIceDisconnected: () => void;
  triggerIceFailed: () => void;
  triggerIceConnected: () => void;
} | null = null;

vi.mock("@/transport/webrtc.channel", () => ({
  WebRTCChannel: class {
    readonly kind = "p2p" as const;
    private open = false;
    private iceState: RTCIceConnectionState = "new";
    private dcClosed = false;
    private signalingStable = true;
    constructor(
      _iceServers: RTCIceServer[],
      private readonly isInitiator: boolean,
      private readonly callbacks: MockP2PCallbacks,
    ) {
      mockP2PInstance = {
        open: false,
        iceState: "new",
        dcClosed: false,
        signalingStable: true,
        isInitiator,
        restartCount: 0,
        callbacks,
        triggerOpen: () => {
          this.open = true;
          this.dcClosed = false;
          this.iceState = "connected";
          if (mockP2PInstance) {
            mockP2PInstance.open = true;
            mockP2PInstance.dcClosed = false;
            mockP2PInstance.iceState = "connected";
          }
          this.callbacks.onOpen();
        },
        triggerClose: () => {
          this.open = false;
          this.dcClosed = true;
          if (mockP2PInstance) {
            mockP2PInstance.open = false;
            mockP2PInstance.dcClosed = true;
          }
          this.callbacks.onClose();
        },
        triggerIceDisconnected: () => {
          this.iceState = "disconnected";
          if (mockP2PInstance) mockP2PInstance.iceState = "disconnected";
          this.callbacks.onIceDisconnected?.();
        },
        triggerIceFailed: () => {
          this.iceState = "failed";
          if (mockP2PInstance) mockP2PInstance.iceState = "failed";
          this.callbacks.onIceFailed?.();
        },
        triggerIceConnected: () => {
          this.iceState = "connected";
          if (mockP2PInstance) mockP2PInstance.iceState = "connected";
          this.callbacks.onIceConnected?.();
        },
      };
    }
    maxChunkBytes() {
      return 32 * 1024;
    }
    isOpen() {
      return this.open && this.iceState !== "failed" && this.iceState !== "closed";
    }
    canRestartIce() {
      const stable = mockP2PInstance ? mockP2PInstance.signalingStable : this.signalingStable;
      return (
        this.isInitiator &&
        stable &&
        !this.dcClosed &&
        (this.iceState === "disconnected" || this.iceState === "failed")
      );
    }
    async sendFrame() {}
    async startOffer() {}
    async restartIce() {
      if (!this.canRestartIce()) {
        return false;
      }
      if (mockP2PInstance) mockP2PInstance.restartCount += 1;
      return true;
    }
    async handleRemoteSignal() {}
    close() {
      this.open = false;
      this.dcClosed = true;
    }
  },
}));

describe("TransportCoordinator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockP2PInstance = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("falls back to relay when P2P probe times out", () => {
    const states: TransportState[] = [];
    const coord = new TransportCoordinator(true, {
      onStateChange: (s) => states.push(s),
      onEncryptedSignal: async () => {},
      onBinaryFrame: () => {},
    });

    const fakeWs = { readyState: 1, send: () => {}, close: () => {} } as unknown as WebSocket;
    vi.stubGlobal("WebSocket", { OPEN: 1 });

    coord.start(fakeWs, [], true);
    expect(states[states.length - 1]).toBe("probing_p2p");
    expect(coord.activeChannel()?.kind).toBe("relay");

    vi.advanceTimersByTime(appConfig.p2pConnectTimeoutMs);
    expect(states[states.length - 1]).toBe("relay_connected");
    expect(coord.activeChannel()?.kind).toBe("relay");
    coord.stop();
  });

  it("switches to P2P on open and degrades to relay when P2P closes", () => {
    const states: TransportState[] = [];
    const coord = new TransportCoordinator(true, {
      onStateChange: (s) => states.push(s),
      onEncryptedSignal: async () => {},
      onBinaryFrame: () => {},
    });

    const fakeWs = { readyState: 1, send: () => {}, close: () => {} } as unknown as WebSocket;
    vi.stubGlobal("WebSocket", { OPEN: 1 });

    coord.start(fakeWs, [], false);
    mockP2PInstance?.triggerOpen();
    expect(states[states.length - 1]).toBe("p2p_connected");
    expect(coord.activeChannel()?.kind).toBe("p2p");

    mockP2PInstance?.triggerClose();
    expect(states[states.length - 1]).toBe("relay_connected");
    expect(coord.activeChannel()?.kind).toBe("relay");
    coord.stop();
  });

  it("restarts ICE while P2P DataChannel is open, respects cooldown, and resets budget after stable recovery", async () => {
    const coord = new TransportCoordinator(true, {
      onStateChange: () => {},
      onEncryptedSignal: async () => {},
      onBinaryFrame: () => {},
    });

    const fakeWs = { readyState: 1, send: () => {}, close: () => {} } as unknown as WebSocket;
    vi.stubGlobal("WebSocket", { OPEN: 1 });

    coord.start(fakeWs, [], true);
    mockP2PInstance?.triggerOpen();

    mockP2PInstance?.triggerIceDisconnected();
    await vi.advanceTimersByTimeAsync(1999);
    expect(mockP2PInstance?.restartCount).toBe(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(mockP2PInstance?.restartCount).toBe(1);

    mockP2PInstance?.triggerIceDisconnected();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mockP2PInstance?.restartCount).toBe(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(mockP2PInstance?.restartCount).toBe(2);

    mockP2PInstance?.triggerIceDisconnected();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mockP2PInstance?.restartCount).toBe(3);

    mockP2PInstance?.triggerIceDisconnected();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mockP2PInstance?.restartCount).toBe(3);

    mockP2PInstance?.triggerIceConnected();
    await vi.advanceTimersByTimeAsync(10_000);

    mockP2PInstance?.triggerIceDisconnected();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(mockP2PInstance?.restartCount).toBe(4);
    coord.stop();
  });

  it("degrades immediately on ICE failed and skips restart when DataChannel is closed, signaling is unstable, or non-initiator", async () => {
    const states: TransportState[] = [];
    const coord = new TransportCoordinator(true, {
      onStateChange: (s) => states.push(s),
      onEncryptedSignal: async () => {},
      onBinaryFrame: () => {},
    });

    const fakeWs = { readyState: 1, send: () => {}, close: () => {} } as unknown as WebSocket;
    vi.stubGlobal("WebSocket", { OPEN: 1 });

    coord.start(fakeWs, [], true);
    mockP2PInstance?.triggerOpen();
    expect(coord.activeChannel()?.kind).toBe("p2p");

    if (mockP2PInstance) mockP2PInstance.signalingStable = false;
    mockP2PInstance?.triggerIceFailed();
    expect(states[states.length - 1]).toBe("relay_connected");
    expect(coord.activeChannel()?.kind).toBe("relay");

    await vi.advanceTimersByTimeAsync(5_000);
    expect(mockP2PInstance?.restartCount).toBe(0);

    if (mockP2PInstance) mockP2PInstance.signalingStable = true;
    mockP2PInstance?.triggerClose();
    mockP2PInstance?.triggerIceFailed();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mockP2PInstance?.restartCount).toBe(0);
    coord.stop();

    coord.start(fakeWs, [], false);
    mockP2PInstance?.triggerOpen();
    mockP2PInstance?.triggerIceDisconnected();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mockP2PInstance?.restartCount).toBe(0);
    coord.stop();
  });
});
