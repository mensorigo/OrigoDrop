import { describe, expect, it } from "vitest";
import {
  createInitialSessionState,
  sessionStateReducer,
} from "@/hooks/sessionStateReducer";
import type { DerivedIdentity } from "@/types/identity";

const MOCK_IDENTITY: DerivedIdentity = {
  secretBytes: new Uint8Array(16).fill(1),
  secretCode: "0000-0000-0000-0000-0000-0000-0000",
  roomId: "0123456789abcdef0123456789abcdef",
  psk: new Uint8Array(32).fill(2),
};

function makeInitial() {
  return createInitialSessionState({
    restoring: false,
    wasPaired: false,
    entryMode: "creator",
    roomCreatedAt: null,
    messages: [],
    offeredFiles: [],
    autoResumeFileIds: [],
  });
}

describe("sessionStateReducer", () => {
  it("clears messages and pairing flags on PREPARE_FRESH_ENTRY", () => {
    let state = makeInitial();
    state = sessionStateReducer(state, {
      type: "ADD_MESSAGE",
      item: {
        id: "m1",
        sender: "peer",
        kind: "text",
        text: "hello",
        timestamp: 1000,
      },
    });
    state = sessionStateReducer(state, {
      type: "PATCH",
      patch: { resumedPairedSession: true, verifySynced: true },
    });

    const next = sessionStateReducer(state, {
      type: "PREPARE_FRESH_ENTRY",
      entryMode: "joiner",
    });

    expect(next.entryMode).toBe("joiner");
    expect(next.messages).toEqual([]);
    expect(next.resumedPairedSession).toBe(false);
    expect(next.verifySynced).toBe(false);
  });

  it("resets room state and sets error on RESET_TO_ENTRY", () => {
    let state = makeInitial();
    state = sessionStateReducer(state, {
      type: "APPLY_CONNECT",
      identity: MOCK_IDENTITY,
      roomCreatedAt: 12345,
    });
    state = sessionStateReducer(state, {
      type: "PATCH",
      patch: { roomState: "ready", transportState: "p2p_connected", sasCode: "123456" },
    });

    const reset = sessionStateReducer(state, {
      type: "RESET_TO_ENTRY",
      errorCode: "ERR_ROOM_DISSOLVED",
    });

    expect(reset.identity).toBeNull();
    expect(reset.roomCreatedAt).toBeNull();
    expect(reset.roomState).toBe("idle");
    expect(reset.transportState).toBe("disconnected");
    expect(reset.sasCode).toBeNull();
    expect(reset.messages).toEqual([]);
    expect(reset.lastError?.code).toBe("ERR_ROOM_DISSOLVED");
  });

  it("updates file message progress and marks messages read", () => {
    let state = makeInitial();
    state = sessionStateReducer(state, {
      type: "ADD_MESSAGE",
      item: {
        id: "f1",
        sender: "self",
        kind: "file",
        fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        name: "a.bin",
        size: 100,
        progress: 0,
        status: "offered",
        timestamp: 1000,
        read: false,
      },
    });

    state = sessionStateReducer(state, {
      type: "UPDATE_FILE_MESSAGE",
      fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      patch: { progress: 50, status: "transferring" },
    });
    state = sessionStateReducer(state, {
      type: "MARK_MESSAGES_READ",
      sender: "self",
      ids: ["f1"],
    });

    const msg = state.messages[0];
    expect(msg.kind).toBe("file");
    if (msg.kind === "file") {
      expect(msg.progress).toBe(50);
      expect(msg.status).toBe("transferring");
      expect(msg.read).toBe(true);
    }
  });
});
