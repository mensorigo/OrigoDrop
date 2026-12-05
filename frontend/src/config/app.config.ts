export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

export interface AppConfig {
  readonly logLevel: LogLevel;
  readonly p2pChunkBytes: number;
  readonly relayChunkBytes: number;
  readonly highWaterMarkBytes: number;
  readonly lowWaterMarkBytes: number;
  readonly recvWindowBytes: number;
  readonly creditStepBytes: number;
  readonly autoReceiveMaxBytes: number;
  readonly maxFileBytes: number;
  readonly sessionMemoryMaxBytes: number;
  readonly p2pConnectTimeoutMs: number;
  readonly reconnectEnabled: boolean;
  readonly appVersion: string;
  readonly githubUrl: string;
  readonly feedbackUrl: string;
}

function envNumber(key: string, fallback: number): number {
  const raw = import.meta.env[key];
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

function envString(key: string, fallback: string): string {
  const raw = import.meta.env[key];
  if (typeof raw === "string" && raw.trim() !== "") {
    return raw.trim();
  }
  return fallback;
}

function envBool(key: string, fallback: boolean): boolean {
  const raw = import.meta.env[key];
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0") return false;
  }
  return fallback;
}

function envLogLevel(): LogLevel {
  const raw = envString("VITE_LOG_LEVEL", import.meta.env.PROD ? "warn" : "debug");
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error" || raw === "silent") {
    return raw;
  }
  return "warn";
}

export const appConfig: AppConfig = {
  logLevel: envLogLevel(),
  p2pChunkBytes: envNumber("VITE_P2P_CHUNK_BYTES", 32 * 1024),
  relayChunkBytes: envNumber("VITE_RELAY_CHUNK_BYTES", 256 * 1024),
  highWaterMarkBytes: envNumber("VITE_HIGH_WATER_BYTES", 4 * 1024 * 1024),
  lowWaterMarkBytes: envNumber("VITE_LOW_WATER_BYTES", 1024 * 1024),
  recvWindowBytes: envNumber("VITE_RECV_WINDOW_BYTES", 8 * 1024 * 1024),
  creditStepBytes: envNumber("VITE_CREDIT_STEP_BYTES", 2 * 1024 * 1024),
  autoReceiveMaxBytes: envNumber("VITE_AUTO_RECEIVE_MAX_BYTES", 50 * 1024 * 1024),
  maxFileBytes: envNumber("VITE_MAX_FILE_BYTES", 100 * 1024 * 1024 * 1024),
  sessionMemoryMaxBytes: envNumber("VITE_SESSION_MEMORY_MAX_BYTES", 4 * 1024 * 1024 * 1024),
  p2pConnectTimeoutMs: envNumber("VITE_P2P_TIMEOUT_MS", 9000),
  reconnectEnabled: envBool("VITE_ENABLE_RECONNECT", true),
  appVersion: envString("VITE_APP_VERSION", "v1.2.7"),
  githubUrl: envString("VITE_GITHUB_URL", "https://github.com/mensorigo/OrigoDrop"),
  feedbackUrl: envString("VITE_FEEDBACK_URL", "https://github.com/mensorigo/OrigoDrop/issues"),
};
