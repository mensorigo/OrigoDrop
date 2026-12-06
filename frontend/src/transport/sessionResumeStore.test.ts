import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSessionResume,
  loadSessionResume,
  loadSessionSnapshot,
  saveSessionResume,
  saveSessionSnapshot,
} from "@/transport/sessionResumeStore";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

describe("sessionResumeStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("sessionStorage", createMemoryStorage());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("saves, loads, and clears valid session resume state", () => {
    saveSessionResume({
      secretCode: "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG",
      slot: "host",
      resumeToken: "tok123",
      entryMode: "creator",
      wasPaired: true,
    });

    const loaded = loadSessionResume();
    expect(loaded).toEqual(
      expect.objectContaining({
        secretCode: "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG",
        slot: "host",
        resumeToken: "tok123",
        entryMode: "creator",
        wasPaired: true,
      }),
    );

    clearSessionResume();
    expect(loadSessionResume()).toBeNull();
  });

  it("expires stale stored entries after 5 minutes", () => {
    saveSessionResume({
      secretCode: "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG",
      slot: "guest",
      resumeToken: "tok456",
      entryMode: "joiner",
      wasPaired: false,
    });

    vi.advanceTimersByTime(5 * 60_000 + 1);
    expect(loadSessionResume()).toBeNull();
  });

  it("persists and restores room snapshot with creation time, messages, offers, and auto-resume ids", () => {
    const secret = "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG";
    const createdAt = 1_700_000_000_000;
    saveSessionResume({
      secretCode: secret,
      slot: "guest",
      resumeToken: "tok789",
      entryMode: "joiner",
      wasPaired: true,
    });
    saveSessionSnapshot({
      secretCode: secret,
      roomCreatedAt: createdAt,
      messages: [
        {
          id: "m1",
          sender: "peer",
          kind: "text",
          text: "hello",
          timestamp: createdAt + 1000,
          read: true,
        },
        {
          id: "f1",
          sender: "peer",
          kind: "file",
          fileId: "f1",
          name: "report.pdf",
          size: 4096,
          progress: 45,
          status: "transferring",
          speedBytesPerSec: 12345,
          timestamp: createdAt + 2000,
          read: true,
        },
      ],
      offeredFiles: [
        {
          fileId: "f1",
          name: "report.pdf",
          size: 4096,
          totalChunks: 1,
          chunkSize: 4096,
        },
      ],
      autoResumeFileIds: ["f1"],
    });

    const loaded = loadSessionSnapshot(secret);
    expect(loaded).not.toBeNull();
    expect(loaded?.roomCreatedAt).toBe(createdAt);
    expect(loaded?.messages).toHaveLength(2);
    expect(loaded?.messages[1]).toEqual(
      expect.objectContaining({
        fileId: "f1",
        status: "transferring",
        progress: 45,
      }),
    );
    expect((loaded?.messages[1] as { speedBytesPerSec?: number }).speedBytesPerSec).toBeUndefined();
    expect(loaded?.offeredFiles).toHaveLength(1);
    expect(loaded?.autoResumeFileIds).toEqual(["f1"]);
    expect(loadSessionSnapshot("DIFFERENT-SECRET")).toBeNull();

    clearSessionResume();
    expect(loadSessionSnapshot(secret)).toBeNull();
  });
});
