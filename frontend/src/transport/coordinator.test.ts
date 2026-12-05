import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appConfig } from "@/config/app.config";
import { TransportCoordinator } from "@/transport/coordinator";
import type { TransportState } from "@/types/protocol";

interface MockP2PCallbacks {
  onOpen: () => void;
  onClose: () => void;
}

let mockP2PInstance: {
  open: boolean;
  callbacks: MockP2PCallbacks;
  triggerOpen: () => void;
  triggerClose: () => void;
} | null = null;

vi.mock("@/transport/webrtc.channel", () => ({
  WebRTCChannel: class {
    readonly kind = "p2p" as const;
    private open = false;
    constructor(
      _iceServers: RTCIceServer[],
      _isInitiator: boolean,
      private readonly callbacks: MockP2PCallbacks,
    ) {
      mockP2PInstance = {
        open: false,
        callbacks,
        triggerOpen: () => {
          this.open = true;
          if (mockP2PInstance) mockP2PInstance.open = true;
          this.callbacks.onOpen();
        },
        triggerClose: () => {
          this.open = false;
          if (mockP2PInstance) mockP2PInstance.open = false;
          this.callbacks.onClose();
        },
      };
    }
    maxChunkBytes() {
      return 32 * 1024;
    }
    isOpen() {
      return this.open;
    }
    async sendFrame() {}
    async startOffer() {}
    async handleRemoteSignal() {}
    close() {
      this.open = false;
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
});
