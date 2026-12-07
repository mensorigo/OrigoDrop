import { envNumber } from "@/config/env";

export interface UIConfig {
  readonly copyFeedbackMs: number;
  readonly longPressMs: number;
  readonly metricsTickMs: number;
  readonly statsPollIntervalMs: number;
  readonly maxVisibleNotices: number;
  readonly noticePollIntervalMs: number;
  readonly kexBeatMs: number;
  readonly authBeatMs: number;
  readonly verifiedHoldMs: number;
  readonly exitSafetyMs: number;
  readonly handshakeTimeoutMs: number;
  readonly syncWaitTimeoutMs: number;
  readonly fileGroupMinCount: number;
  readonly fileGroupWindowMs: number;
  readonly inboundFileBatchMs: number;
}

export const uiConfig: UIConfig = {
  copyFeedbackMs: envNumber("VITE_COPY_FEEDBACK_MS", 2000),
  longPressMs: envNumber("VITE_LONG_PRESS_MS", 450),
  metricsTickMs: envNumber("VITE_METRICS_TICK_MS", 1000),
  statsPollIntervalMs: envNumber("VITE_STATS_POLL_INTERVAL_MS", 15_000),
  maxVisibleNotices: envNumber("VITE_MAX_VISIBLE_NOTICES", 3),
  noticePollIntervalMs: envNumber("VITE_NOTICE_POLL_INTERVAL_MS", 60_000),
  kexBeatMs: envNumber("VITE_KEX_BEAT_MS", 380),
  authBeatMs: envNumber("VITE_AUTH_BEAT_MS", 380),
  verifiedHoldMs: envNumber("VITE_VERIFIED_HOLD_MS", 560),
  exitSafetyMs: envNumber("VITE_EXIT_SAFETY_MS", 320),
  handshakeTimeoutMs: envNumber("VITE_HANDSHAKE_TIMEOUT_MS", 8000),
  syncWaitTimeoutMs: envNumber("VITE_SYNC_WAIT_TIMEOUT_MS", 4500),
  fileGroupMinCount: envNumber("VITE_FILE_GROUP_MIN_COUNT", 4),
  fileGroupWindowMs: envNumber("VITE_FILE_GROUP_WINDOW_MS", 10_000),
  inboundFileBatchMs: envNumber("VITE_INBOUND_FILE_BATCH_MS", 40),
};
