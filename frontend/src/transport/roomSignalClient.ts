import { appConfig } from "@/config/app.config";
import { transportConfig } from "@/config/transport.config";
import { normalizeError } from "@/errors/appError";
import type { ErrorCode } from "@/types/error";
import type { IncomingSignalEnvelope, OutgoingSignalEnvelope } from "@/types/protocol";

export interface RuntimeTransportConfig {
  iceServers: RTCIceServer[];
  relayEnabled: boolean;
  reconnectEnabled: boolean;
  reconnectGraceMs: number;
  iceRestartEnabled: boolean;
  manualSasEnabled: boolean;
}

export interface RoomSignalResume {
  slot: "host" | "guest";
  token: string;
}

export interface RoomSignalClientCallbacks {
  onEnvelope: (msg: IncomingSignalEnvelope) => Promise<void>;
  onBinary: (data: Uint8Array) => Promise<void>;
  onSocketError: () => void;
  onSocketClose: (ev: CloseEvent) => void;
  onJoinTimeout: () => void;
  onUnhandledError: (err: ReturnType<typeof normalizeError>) => void;
}

const CLOSE_REASON_CODES: Record<number, ErrorCode> = {
  4000: "ERR_BAD_REQUEST",
  4001: "ERR_INVALID_ROOM_ID",
  4003: "ERR_ORIGIN_FORBIDDEN",
  4005: "ERR_METHOD_NOT_ALLOWED",
  4009: "ERR_ROOM_FULL",
  4010: "ERR_ROOM_BLACKLISTED",
  4013: "ERR_MAX_ROOMS",
  4014: "ERR_MAX_ROOMS_PER_IP",
  4020: "ERR_RELAY_DISABLED",
  4021: "ERR_QUOTA_EXCEEDED",
  4022: "ERR_FRAME_TOO_LARGE",
  4023: "ERR_KICKED",
  4024: "ERR_ROOM_DISSOLVED",
  4025: "ERR_CONN_INTERRUPTED",
  4029: "ERR_RATE_LIMITED",
  4500: "ERR_INTERNAL",
};

const KNOWN_REASON_SET = new Set<string>(Object.values(CLOSE_REASON_CODES));

export function resolveCloseErrorCode(ev: CloseEvent): ErrorCode | null {
  if (CLOSE_REASON_CODES[ev.code]) {
    return CLOSE_REASON_CODES[ev.code];
  }
  if (ev.reason && KNOWN_REASON_SET.has(ev.reason)) {
    return ev.reason as ErrorCode;
  }
  return null;
}

const ICE_CONFIG_CACHE_KEY = "origodrop_ice_cfg_v1";

function loadCachedRuntimeConfig(): RuntimeTransportConfig | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(ICE_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: unknown; cfg?: RuntimeTransportConfig };
    if (
      typeof parsed?.savedAt !== "number" ||
      Date.now() - parsed.savedAt > transportConfig.sessionResumeMaxAgeMs ||
      !parsed.cfg ||
      !Array.isArray(parsed.cfg.iceServers)
    ) {
      sessionStorage.removeItem(ICE_CONFIG_CACHE_KEY);
      return null;
    }
    return parsed.cfg;
  } catch {
    return null;
  }
}

function saveCachedRuntimeConfig(cfg: RuntimeTransportConfig): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(ICE_CONFIG_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), cfg }));
  } catch {}
}

export async function fetchRuntimeTransportConfig(
  parentSignal: AbortSignal,
  preferCache = false,
): Promise<RuntimeTransportConfig> {
  if (preferCache) {
    const cached = loadCachedRuntimeConfig();
    if (cached) {
      return cached;
    }
  }
  const iceCtrl = new AbortController();
  const onAbort = () => iceCtrl.abort();
  parentSignal.addEventListener("abort", onAbort);
  const timer = setTimeout(() => iceCtrl.abort(), transportConfig.iceFetchTimeoutMs);
  try {
    const res = await fetch("/api/ice-servers", { signal: iceCtrl.signal });
    if (res.ok) {
      const json = (await res.json()) as {
        iceServers: RTCIceServer[];
        relayEnabled: boolean;
        reconnectEnabled?: boolean;
        reconnectGraceMs?: number;
        iceRestartEnabled?: boolean;
        manualSasEnabled?: boolean;
      };
      const cfg: RuntimeTransportConfig = {
        iceServers: json.iceServers,
        relayEnabled: json.relayEnabled,
        reconnectEnabled: Boolean(json.reconnectEnabled),
        reconnectGraceMs: json.reconnectGraceMs ?? 0,
        iceRestartEnabled: json.iceRestartEnabled ?? true,
        manualSasEnabled: Boolean(json.manualSasEnabled),
      };
      saveCachedRuntimeConfig(cfg);
      return cfg;
    }
  } catch {
    void 0;
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener("abort", onAbort);
  }
  const cached = loadCachedRuntimeConfig();
  if (cached) {
    return cached;
  }
  return {
    iceServers: [...transportConfig.fallbackIceServers],
    relayEnabled: true,
    reconnectEnabled: appConfig.reconnectEnabled,
    reconnectGraceMs: transportConfig.fallbackReconnectGraceMs,
    iceRestartEnabled: appConfig.iceRestartEnabled,
    manualSasEnabled: appConfig.manualSasEnabled,
  };
}

export class RoomSignalClient {
  private ws: WebSocket | null = null;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private msgQueue: Promise<void> = Promise.resolve();

  socket(): WebSocket | null {
    return this.ws;
  }

  open(
    roomId: string,
    resume: RoomSignalResume | null,
    signal: AbortSignal,
    callbacks: RoomSignalClientCallbacks,
  ): WebSocket {
    this.close();
    this.msgQueue = Promise.resolve();

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const query = resume ? "resume=1" : "";
    const wsUrl = `${proto}//${window.location.host}/ws/room/${roomId}${query ? `?${query}` : ""}`;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    if (resume) {
      ws.onopen = () => {
        if (this.ws !== ws || signal.aborted) return;
        this.sendEnvelope({
          v: 1,
          type: "resume",
          slot: resume.slot,
          resumeToken: resume.token,
        });
      };
    } else {
      this.joinTimer = setTimeout(() => {
        this.joinTimer = null;
        if (!signal.aborted) {
          callbacks.onJoinTimeout();
        }
      }, transportConfig.joinTimeoutMs);
    }

    ws.onmessage = (event) => {
      this.enqueue(
        async () => {
          if (signal.aborted) return;
          if (event.data instanceof ArrayBuffer) {
            await callbacks.onBinary(new Uint8Array(event.data));
            return;
          }
          const msg = JSON.parse(event.data as string) as IncomingSignalEnvelope;
          await callbacks.onEnvelope(msg);
        },
        callbacks.onUnhandledError,
      );
    };

    ws.onerror = () => {
      callbacks.onSocketError();
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.clearJoinTimer();
      callbacks.onSocketClose(ev);
    };

    return ws;
  }

  enqueue(
    task: () => Promise<void>,
    onError: (err: ReturnType<typeof normalizeError>) => void,
  ): void {
    this.msgQueue = this.msgQueue.then(task).catch((e) => onError(normalizeError(e)));
  }

  sendEnvelope(env: OutgoingSignalEnvelope): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(env));
      } catch {
        void 0;
      }
    }
  }

  clearJoinTimer(): void {
    if (this.joinTimer !== null) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
  }

  close(closeCode?: number): void {
    this.clearJoinTimer();
    if (!this.ws) return;
    const old = this.ws;
    this.ws = null;
    old.onopen = null;
    old.onmessage = null;
    old.onerror = null;
    old.onclose = null;
    try {
      if (closeCode !== undefined) {
        old.close(closeCode);
      } else {
        old.close();
      }
    } catch {
      void 0;
    }
  }
}
