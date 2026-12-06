import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebRTCChannel } from "@/transport/webrtc.channel";

class FakeDataChannel {
  readyState: RTCDataChannelState = "open";
  binaryType: BinaryType = "arraybuffer";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  close(): void {
    this.readyState = "closed";
  }
  send(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

class FakePeerConnection {
  signalingState: RTCSignalingState = "stable";
  iceConnectionState: RTCIceConnectionState = "disconnected";
  connectionState: RTCPeerConnectionState = "connected";
  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ondatachannel: ((ev: RTCDataChannelEvent) => void) | null = null;
  remoteDescCalls = 0;
  rollbackCalls = 0;

  createDataChannel(): RTCDataChannel {
    return new FakeDataChannel() as unknown as RTCDataChannel;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: "v=0" };
  }

  async setLocalDescription(desc?: RTCLocalSessionDescriptionInit): Promise<void> {
    if (desc?.type === "offer") {
      this.signalingState = "have-local-offer";
    } else if (desc?.type === "rollback") {
      this.rollbackCalls += 1;
      this.signalingState = "stable";
    }
  }

  async setRemoteDescription(): Promise<void> {
    if (this.signalingState !== "have-local-offer") {
      throw new Error("InvalidStateError");
    }
    this.remoteDescCalls += 1;
    this.signalingState = "stable";
  }

  async addIceCandidate(): Promise<void> {}

  close(): void {
    this.signalingState = "closed";
    this.iceConnectionState = "closed";
  }
}

describe("WebRTCChannel ICE restart rollback", () => {
  let fakePc: FakePeerConnection | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    fakePc = null;
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        constructor() {
          fakePc = new FakePeerConnection();
          return fakePc;
        }
      },
    );
    vi.stubGlobal(
      "RTCSessionDescription",
      class {
        constructor(init: RTCSessionDescriptionInit) {
          return init;
        }
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rolls back immediately when sending restart offer throws", async () => {
    const ch = new WebRTCChannel([], true, {
      onEncryptedSignal: async () => {
        throw new Error("encrypt failed");
      },
      onBinaryFrame: () => {},
      onOpen: () => {},
      onClose: () => {},
    });

    await expect(ch.restartIce()).rejects.toThrow("encrypt failed");
    expect(fakePc?.rollbackCalls).toBe(1);
    expect(fakePc?.signalingState).toBe("stable");
    expect(ch.canRestartIce()).toBe(true);
    ch.close();
  });

  it("rolls back on answer timeout and ignores stale late answer", async () => {
    const ch = new WebRTCChannel([], true, {
      onEncryptedSignal: async () => {},
      onBinaryFrame: () => {},
      onOpen: () => {},
      onClose: () => {},
    });

    await expect(ch.restartIce()).resolves.toBe(true);
    expect(fakePc?.signalingState).toBe("have-local-offer");

    await vi.advanceTimersByTimeAsync(10_000);
    expect(fakePc?.rollbackCalls).toBe(1);
    expect(fakePc?.signalingState).toBe("stable");

    await expect(
      ch.handleRemoteSignal({ kind: "answer", sdp: { type: "answer", sdp: "v=0" } }),
    ).resolves.toBeUndefined();
    expect(fakePc?.remoteDescCalls).toBe(0);
    ch.close();
  });

  it("times out bufferedAmount drain wait after 15s with ERR_CONN_INTERRUPTED", async () => {
    let createdDc: FakeDataChannel | null = null;
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        constructor() {
          fakePc = new FakePeerConnection();
          fakePc.createDataChannel = () => {
            createdDc = new FakeDataChannel();
            createdDc.bufferedAmount = 10 * 1024 * 1024;
            return createdDc as unknown as RTCDataChannel;
          };
          return fakePc;
        }
      },
    );

    const ch = new WebRTCChannel([], true, {
      onEncryptedSignal: async () => {},
      onBinaryFrame: () => {},
      onOpen: () => {},
      onClose: () => {},
    });

    const sending = ch.sendFrame(new Uint8Array(16));
    const assertion = expect(sending).rejects.toThrow("ERR_CONN_INTERRUPTED");
    await vi.advanceTimersByTimeAsync(15_000);
    await assertion;
    ch.close();
  });
});
