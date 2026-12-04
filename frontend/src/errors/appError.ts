import { logger } from "@/logger/logger";

export type ErrorCode =
  | "ERR_BAD_REQUEST"
  | "ERR_ORIGIN_FORBIDDEN"
  | "ERR_RATE_LIMITED"
  | "ERR_INVALID_ROOM_ID"
  | "ERR_ROOM_FULL"
  | "ERR_ROOM_BLACKLISTED"
  | "ERR_MAX_ROOMS"
  | "ERR_MAX_ROOMS_PER_IP"
  | "ERR_RELAY_DISABLED"
  | "ERR_QUOTA_EXCEEDED"
  | "ERR_FRAME_TOO_LARGE"
  | "ERR_KICKED"
  | "ERR_ROOM_DISSOLVED"
  | "ERR_CONN_INTERRUPTED"
  | "ERR_SESSION_LEFT"
  | "ERR_INTERNAL"
  | "ERR_INVALID_SECRET"
  | "ERR_CRYPTO_FAILED"
  | "ERR_REPLAY_DETECTED"
  | "ERR_PEER_MAC_FAILED"
  | "ERR_STORAGE_FAILED"
  | "ERR_USER_CANCELLED"
  | "ERR_NETWORK_FAILED"
  | "ERR_INSECURE_CONTEXT"
  | "ERR_UNKNOWN";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly recoverable: boolean;
  readonly causeDetail?: unknown;

  constructor(code: ErrorCode, recoverable = true, causeDetail?: unknown) {
    super(code);
    this.name = "AppError";
    this.code = code;
    this.recoverable = recoverable;
    this.causeDetail = causeDetail;
  }
}

const KNOWN_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  "ERR_BAD_REQUEST",
  "ERR_ORIGIN_FORBIDDEN",
  "ERR_RATE_LIMITED",
  "ERR_INVALID_ROOM_ID",
  "ERR_ROOM_FULL",
  "ERR_ROOM_BLACKLISTED",
  "ERR_MAX_ROOMS",
  "ERR_MAX_ROOMS_PER_IP",
  "ERR_RELAY_DISABLED",
  "ERR_QUOTA_EXCEEDED",
  "ERR_FRAME_TOO_LARGE",
  "ERR_KICKED",
  "ERR_ROOM_DISSOLVED",
  "ERR_CONN_INTERRUPTED",
  "ERR_SESSION_LEFT",
  "ERR_INTERNAL",
  "ERR_INVALID_SECRET",
  "ERR_CRYPTO_FAILED",
  "ERR_REPLAY_DETECTED",
  "ERR_PEER_MAC_FAILED",
  "ERR_STORAGE_FAILED",
  "ERR_USER_CANCELLED",
  "ERR_NETWORK_FAILED",
  "ERR_INSECURE_CONTEXT",
  "ERR_UNKNOWN",
]);

export function toErrorCode(raw: string): ErrorCode {
  return KNOWN_CODES.has(raw) ? (raw as ErrorCode) : "ERR_UNKNOWN";
}

export function normalizeError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }
  if (err instanceof DOMException && err.name === "AbortError") {
    return new AppError("ERR_USER_CANCELLED", true, err);
  }
  if (err instanceof Error) {
    return new AppError("ERR_UNKNOWN", true, err.message);
  }
  return new AppError("ERR_UNKNOWN", true, err);
}

export function installGlobalErrorHandlers(onError: (err: AppError) => void): () => void {
  const onUnhandledRejection = (event: PromiseRejectionEvent): void => {
    const appErr = normalizeError(event.reason);
    logger.error("unhandled rejection", { code: appErr.code });
    onError(appErr);
  };
  const onWindowError = (event: ErrorEvent): void => {
    const appErr = normalizeError(event.error ?? event.message);
    logger.error("window error", { code: appErr.code });
    onError(appErr);
  };
  window.addEventListener("unhandledrejection", onUnhandledRejection);
  window.addEventListener("error", onWindowError);
  return () => {
    window.removeEventListener("unhandledrejection", onUnhandledRejection);
    window.removeEventListener("error", onWindowError);
  };
}
