import { lanConfig } from "@/config/lan.config";
import type {
  LanClientEnvelope,
  LanServerEnvelope,
  LanStatusResponse,
} from "@/features/lan-discovery/types";

export async function fetchLanStatus(signal: AbortSignal): Promise<LanStatusResponse | null> {
  if (!lanConfig.enabled) return null;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal.addEventListener("abort", onAbort);
  const timer = setTimeout(() => ctrl.abort(), lanConfig.statusTimeoutMs);
  try {
    const res = await fetch("/api/lan/status", { signal: ctrl.signal });
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<LanStatusResponse>;
    if (!json.enabled) return null;
    return {
      enabled: true,
      inviteTimeoutMs:
        typeof json.inviteTimeoutMs === "number" && json.inviteTimeoutMs > 0
          ? json.inviteTimeoutMs
          : lanConfig.defaultInviteTimeoutMs,
      inviteCooldownMs:
        typeof json.inviteCooldownMs === "number" && json.inviteCooldownMs > 0
          ? json.inviteCooldownMs
          : lanConfig.defaultInviteCooldownMs,
      declineCooldownMs:
        typeof json.declineCooldownMs === "number" && json.declineCooldownMs > 0
          ? json.declineCooldownMs
          : lanConfig.defaultDeclineCooldownMs,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

export interface LanClientCallbacks {
  onOpen: () => void;
  onMessage: (env: LanServerEnvelope) => void;
  onDisconnect: () => void;
}

export class LanDiscoveryClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private attempt = 0;

  constructor(private readonly callbacks: LanClientCallbacks) {}

  start(): void {
    this.closed = false;
    this.connect();
  }

  send(env: LanClientEnvelope): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(env));
      return true;
    } catch {
      return false;
    }
  }

  stop(): void {
    this.closed = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const old = this.ws;
    this.ws = null;
    if (old) {
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try {
        old.close(1000);
      } catch {
        void 0;
      }
    }
  }

  private connect(): void {
    if (this.closed) return;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/lan`);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws || this.closed) return;
      this.attempt = 0;
      this.callbacks.onOpen();
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws || this.closed || typeof event.data !== "string") return;
      try {
        const parsed = JSON.parse(event.data) as LanServerEnvelope;
        if (parsed.type === "ping") {
          this.send({ v: 1, type: "pong" });
          return;
        }
        this.callbacks.onMessage(parsed);
      } catch {
        void 0;
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.callbacks.onDisconnect();
      if (!this.closed) {
        const delay = Math.min(
          lanConfig.reconnectBaseMs * Math.pow(2, this.attempt),
          lanConfig.reconnectMaxMs,
        );
        this.attempt += 1;
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, delay);
      }
    };
  }
}
