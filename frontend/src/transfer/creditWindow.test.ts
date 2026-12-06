import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreditWindow } from "@/transfer/creditWindow";

describe("CreditWindow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves immediately when balance is sufficient and waits for grant when depleted", async () => {
    const win = new CreditWindow(1024);
    await win.waitFor(512, 5000);
    win.consume(1024);
    expect(win.available).toBe(0);

    let resolved = false;
    const waiting = win.waitFor(512, 5000).then(() => {
      resolved = true;
    });

    await Promise.resolve();
    expect(resolved).toBe(false);

    win.grant(256);
    await Promise.resolve();
    expect(resolved).toBe(false);

    win.grant(256);
    await waiting;
    expect(resolved).toBe(true);
    expect(win.available).toBe(512);
  });

  it("rejects with ERR_CONN_INTERRUPTED when CreditAck times out", async () => {
    const win = new CreditWindow(0);
    const waiting = win.waitFor(1024, 15_000);
    const assertion = expect(waiting).rejects.toThrow("ERR_CONN_INTERRUPTED");
    await vi.advanceTimersByTimeAsync(15_000);
    await assertion;
  });

  it("enforces overall deadline even when peer trickles tiny credit grants", async () => {
    const win = new CreditWindow(0);
    const waiting = win.waitFor(1024, 100);
    const assertion = expect(waiting).rejects.toThrow("ERR_CONN_INTERRUPTED");

    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(30);
      win.grant(1);
    }
    await assertion;
  });

  it("wakes waiters immediately when aborted", async () => {
    const win = new CreditWindow(0);
    const waiting = win.waitFor(1024, 15_000);
    win.abort();
    await waiting;
    expect(win.isAborted).toBe(true);
  });

  it("caps balance at maxBalance when peer sends excessive credit grants", () => {
    const win = new CreditWindow(1024);
    win.consume(512);
    win.grant(Number.MAX_SAFE_INTEGER);
    expect(win.available).toBe(1024);
  });
});
