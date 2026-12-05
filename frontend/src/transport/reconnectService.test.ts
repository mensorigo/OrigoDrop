import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReconnectService, ManagedReconnectService } from "./reconnectService";

describe("ReconnectService", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns false immediately when disabled", () => {
    const svc = createReconnectService({ enabled: false, graceMs: 20_000 });
    expect(svc.isEnabled()).toBe(false);
    const attempt = vi.fn();
    const exhausted = vi.fn();
    expect(svc.schedule(attempt, exhausted)).toBe(false);
    vi.advanceTimersByTime(30_000);
    expect(attempt).not.toHaveBeenCalled();
    expect(exhausted).not.toHaveBeenCalled();
  });

  it("skips reconnect on intentional close", () => {
    const svc = new ManagedReconnectService({ enabled: true, graceMs: 10_000, backoffMs: [500] });
    svc.markIntentionalClose();
    const attempt = vi.fn();
    const exhausted = vi.fn();
    expect(svc.schedule(attempt, exhausted)).toBe(false);
    vi.advanceTimersByTime(15_000);
    expect(attempt).not.toHaveBeenCalled();
    expect(exhausted).not.toHaveBeenCalled();
  });

  it("retries with backoff and exhausts at grace deadline", () => {
    const svc = new ManagedReconnectService({
      enabled: true,
      graceMs: 3_000,
      backoffMs: [500, 1000],
    });
    const attempt = vi.fn();
    const exhausted = vi.fn();

    expect(svc.schedule(attempt, exhausted)).toBe(true);
    vi.advanceTimersByTime(500);
    expect(attempt).toHaveBeenCalledTimes(1);

    expect(svc.schedule(attempt, exhausted)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(exhausted).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1600);
    expect(exhausted).toHaveBeenCalledTimes(1);
  });

  it("resets timers on successful connection and runtime disable", () => {
    const svc = new ManagedReconnectService({
      enabled: true,
      graceMs: 5_000,
      backoffMs: [500],
    });
    const attempt = vi.fn();
    const exhausted = vi.fn();

    expect(svc.schedule(attempt, exhausted)).toBe(true);
    svc.onConnected();
    vi.advanceTimersByTime(10_000);
    expect(attempt).not.toHaveBeenCalled();
    expect(exhausted).not.toHaveBeenCalled();

    svc.configure({ enabled: false, graceMs: 0 });
    expect(svc.isEnabled()).toBe(false);
    expect(svc.schedule(attempt, exhausted)).toBe(false);
  });
});
