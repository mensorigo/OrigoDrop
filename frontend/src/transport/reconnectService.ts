import { transportConfig } from "@/config/transport.config";

export interface ReconnectPolicy {
  enabled: boolean;
  graceMs: number;
  backoffMs?: number[];
}

export interface ReconnectService {
  isEnabled(): boolean;
  configure(policy: ReconnectPolicy): void;
  markIntentionalClose(): void;
  clearIntentionalClose(): void;
  schedule(attemptFn: () => void, onExhausted: () => void): boolean;
  onConnected(): void;
  reset(): void;
}

export class NoopReconnectService implements ReconnectService {
  isEnabled(): boolean {
    return false;
  }
  configure(_policy: ReconnectPolicy): void {}
  markIntentionalClose(): void {}
  clearIntentionalClose(): void {}
  schedule(_attemptFn: () => void, _onExhausted: () => void): boolean {
    return false;
  }
  onConnected(): void {}
  reset(): void {}
}

export class ManagedReconnectService implements ReconnectService {
  private enabled: boolean;
  private graceMs: number;
  private backoffMs: number[];
  private intentionalClose = false;
  private attempt = 0;
  private deadlineAt: number | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private onlineHandler: (() => void) | null = null;

  constructor(policy: ReconnectPolicy) {
    this.enabled = policy.enabled;
    this.graceMs = policy.graceMs;
    this.backoffMs =
      policy.backoffMs && policy.backoffMs.length > 0
        ? policy.backoffMs
        : [...transportConfig.reconnectBackoffMs];
  }

  isEnabled(): boolean {
    return this.enabled && this.graceMs > 0;
  }

  configure(policy: ReconnectPolicy): void {
    this.enabled = policy.enabled;
    this.graceMs = policy.graceMs;
    if (policy.backoffMs && policy.backoffMs.length > 0) {
      this.backoffMs = policy.backoffMs;
    }
    if (!this.isEnabled()) {
      this.clearTimers();
      this.attempt = 0;
      this.deadlineAt = null;
    }
  }

  markIntentionalClose(): void {
    this.intentionalClose = true;
    this.clearTimers();
  }

  clearIntentionalClose(): void {
    this.intentionalClose = false;
  }

  schedule(attemptFn: () => void, onExhausted: () => void): boolean {
    if (!this.isEnabled() || this.intentionalClose) {
      return false;
    }

    const now = Date.now();
    if (this.deadlineAt === null) {
      this.deadlineAt = now + this.graceMs;
      this.deadlineTimer = setTimeout(() => {
        this.reset();
        onExhausted();
      }, this.graceMs);
    }

    const remaining = this.deadlineAt - now;
    if (remaining <= 0) {
      this.reset();
      onExhausted();
      return false;
    }

    this.clearRetryTimer();
    this.clearOnlineListener();

    const idx = Math.min(this.attempt, this.backoffMs.length - 1);
    const delay = Math.min(this.backoffMs[idx], Math.max(50, remaining - 50));
    this.attempt += 1;

    const triggerAttempt = () => {
      this.clearRetryTimer();
      this.clearOnlineListener();
      attemptFn();
    };

    this.retryTimer = setTimeout(triggerAttempt, delay);

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      this.onlineHandler = triggerAttempt;
      window.addEventListener("online", triggerAttempt, { once: true });
    }

    return true;
  }

  onConnected(): void {
    this.clearTimers();
    this.attempt = 0;
    this.deadlineAt = null;
    this.intentionalClose = false;
  }

  reset(): void {
    this.clearTimers();
    this.attempt = 0;
    this.deadlineAt = null;
    this.intentionalClose = false;
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private clearDeadlineTimer(): void {
    if (this.deadlineTimer !== null) {
      clearTimeout(this.deadlineTimer);
      this.deadlineTimer = null;
    }
  }

  private clearOnlineListener(): void {
    if (this.onlineHandler && typeof window !== "undefined") {
      window.removeEventListener("online", this.onlineHandler);
      this.onlineHandler = null;
    }
  }

  private clearTimers(): void {
    this.clearRetryTimer();
    this.clearDeadlineTimer();
    this.clearOnlineListener();
  }
}

export function createReconnectService(policy: ReconnectPolicy): ReconnectService {
  if (!policy.enabled || policy.graceMs <= 0) {
    return new NoopReconnectService();
  }
  return new ManagedReconnectService(policy);
}
