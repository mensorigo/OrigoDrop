import { transferConfig } from "@/config/transfer.config";

export class StallWatchdog {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  arm(key: string, onTimeout: () => void): void {
    this.clear(key);
    const timer = setTimeout(() => {
      this.timers.delete(key);
      onTimeout();
    }, transferConfig.recvStallTimeoutMs);
    this.timers.set(key, timer);
  }

  clear(key: string): void {
    const existing = this.timers.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.timers.delete(key);
    }
  }

  clearAll(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }
}
