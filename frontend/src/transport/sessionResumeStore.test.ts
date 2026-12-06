import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSessionResume,
  loadSessionResume,
  saveSessionResume,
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
});
