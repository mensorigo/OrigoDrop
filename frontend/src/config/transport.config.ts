import { envIceServers, envNumber, envNumberList } from "@/config/env";

export interface TransportConfig {
  readonly fallbackIceServers: readonly RTCIceServer[];
  readonly iceFetchTimeoutMs: number;
  readonly joinTimeoutMs: number;
  readonly iceRestartDebounceMs: number;
  readonly iceRestartCooldownMs: number;
  readonly iceStableResetMs: number;
  readonly maxIceRestarts: number;
  readonly iceRestartAnswerTimeoutMs: number;
  readonly bufferDrainTimeoutMs: number;
  readonly fallbackReconnectGraceMs: number;
  readonly sessionResumeMaxAgeMs: number;
  readonly reconnectBackoffMs: readonly number[];
}

export const transportConfig: TransportConfig = {
  fallbackIceServers: envIceServers("VITE_FALLBACK_STUN_SERVERS", [
    { urls: ["stun:stun.miwifi.com:3478"] },
    { urls: ["stun:stun.chat.bilibili.com:3478"] },
    { urls: ["stun:stun.cloudflare.com:3478"] },
    { urls: ["stun:stun.l.google.com:19302"] },
  ]),
  iceFetchTimeoutMs: envNumber("VITE_ICE_FETCH_TIMEOUT_MS", 2500),
  joinTimeoutMs: envNumber("VITE_JOIN_TIMEOUT_MS", 8000),
  iceRestartDebounceMs: envNumber("VITE_ICE_RESTART_DEBOUNCE_MS", 2000),
  iceRestartCooldownMs: envNumber("VITE_ICE_RESTART_COOLDOWN_MS", 15_000),
  iceStableResetMs: envNumber("VITE_ICE_STABLE_RESET_MS", 10_000),
  maxIceRestarts: envNumber("VITE_MAX_ICE_RESTARTS", 3),
  iceRestartAnswerTimeoutMs: envNumber("VITE_ICE_RESTART_ANSWER_TIMEOUT_MS", 10_000),
  bufferDrainTimeoutMs: envNumber("VITE_BUFFER_DRAIN_TIMEOUT_MS", 15_000),
  fallbackReconnectGraceMs: envNumber("VITE_FALLBACK_RECONNECT_GRACE_MS", 20_000),
  sessionResumeMaxAgeMs: envNumber("VITE_SESSION_RESUME_MAX_AGE_MS", 5 * 60_000),
  reconnectBackoffMs: envNumberList("VITE_RECONNECT_BACKOFF_MS", [600, 1200, 2400, 4000]),
};
