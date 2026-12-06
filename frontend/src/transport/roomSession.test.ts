import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomSession } from "@/transport/roomSession";
import { NoopReconnectService } from "@/transport/reconnectService";
import type { DerivedIdentity } from "@/types/identity";
import type { ErrorCode } from "@/types/error";

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.OPEN;
  binaryType = "blob";
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
  }

  emitJson(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }
}

const TEST_IDENTITY: DerivedIdentity = {
  secretBytes: new Uint8Array(11).fill(1),
  secretCode: "0000-0000-0000-0000-0000",
  roomId: "0123456789abcdef0123456789abcdef",
  psk: new Uint8Array(32).fill(2),
};

describe("RoomSession protocol guardrails", () => {
  const origWebSocket = globalThis.WebSocket;
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;

  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal("window", {
      location: { protocol: "https:", host: "drop.example.com" },
      setTimeout,
      clearTimeout,
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          iceServers: [],
          relayEnabled: true,
          reconnectEnabled: false,
          reconnectGraceMs: 0,
        }),
      })),
    );
  });

  afterEach(() => {
    vi.stubGlobal("WebSocket", origWebSocket);
    vi.stubGlobal("fetch", origFetch);
    vi.stubGlobal("window", origWindow);
  });

  it("dissolves with ERR_PROTOCOL_MISMATCH and does not emit mac_fail on proto mismatch", async () => {
    const dissolved: ErrorCode[] = [];
    const session = new RoomSession(
      {
        onRoomStateChange: () => {},
        onTransportStateChange: () => {},
        onSasCodeChange: () => {},
        onVerifySyncedChange: () => {},
        onError: () => {},
        onDissolved: (code) => dissolved.push(code),
        onAppFrame: async () => {},
      },
      new NoopReconnectService(),
    );

    await session.connect(TEST_IDENTITY);
    const ws = FakeWebSocket.instances[0];
    expect(ws).toBeDefined();

    ws.emitJson({ v: 1, type: "joined", role: "host", peerCount: 1 });
    ws.emitJson({ v: 1, type: "ecdh_pub", pub: "AAAA", proto: 999 });

    await vi.waitFor(() => {
      expect(dissolved).toEqual(["ERR_PROTOCOL_MISMATCH"]);
    });
    expect(ws.sent.some((raw) => raw.includes("mac_fail"))).toBe(false);
    session.destroy();
  });

  it("aborts active transfers on ERR_QUOTA_EXCEEDED without dissolving the room", async () => {
    const dissolved: ErrorCode[] = [];
    const onTransferAbort = vi.fn();
    const onError = vi.fn();
    const session = new RoomSession(
      {
        onRoomStateChange: () => {},
        onTransportStateChange: () => {},
        onSasCodeChange: () => {},
        onVerifySyncedChange: () => {},
        onError,
        onTransferAbort,
        onDissolved: (code) => dissolved.push(code),
        onAppFrame: async () => {},
      },
      new NoopReconnectService(),
    );

    await session.connect(TEST_IDENTITY);
    const ws = FakeWebSocket.instances[0];
    ws.emitJson({ v: 1, type: "joined", role: "host", peerCount: 1 });
    ws.emitJson({ v: 1, type: "error", code: "ERR_QUOTA_EXCEEDED" });

    await vi.waitFor(() => {
      expect(onTransferAbort).toHaveBeenCalledTimes(1);
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(dissolved).toEqual([]);
    session.destroy();
  });

  it("sends resume credentials in first frame instead of query string and stops reconnect when replaced", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          iceServers: [],
          relayEnabled: true,
          reconnectEnabled: true,
          reconnectGraceMs: 20_000,
        }),
      })),
    );
    const dissolved: ErrorCode[] = [];
    const session = new RoomSession({
      onRoomStateChange: () => {},
      onTransportStateChange: () => {},
      onSasCodeChange: () => {},
      onVerifySyncedChange: () => {},
      onError: () => {},
      onDissolved: (code) => dissolved.push(code),
      onAppFrame: async () => {},
    });

    await session.connect(TEST_IDENTITY, {
      slot: "host",
      token: "secret-resume-token",
      wasPaired: true,
    });
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toContain("?resume=1");
    expect(ws.url).not.toContain("secret-resume-token");
    expect(ws.url).not.toContain("slot=");
    ws.onopen?.();
    expect(ws.sent).toHaveLength(1);
    expect(JSON.parse(ws.sent[0])).toEqual({
      v: 1,
      type: "resume",
      slot: "host",
      resumeToken: "secret-resume-token",
    });

    ws.onclose?.({ code: 1001, reason: "replaced" } as CloseEvent);
    expect(dissolved).toEqual(["ERR_CONN_INTERRUPTED"]);
    expect(FakeWebSocket.instances).toHaveLength(1);
    session.destroy();
  });
});
