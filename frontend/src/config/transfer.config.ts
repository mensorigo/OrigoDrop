import { envNumber } from "@/config/env";

export interface TransferConfig {
  readonly creditWaitTimeoutMs: number;
  readonly recvStallTimeoutMs: number;
  readonly speedSampleIntervalMs: number;
  readonly hashChunkBytes: number;
  readonly diskWriteBufferBytes: number;
  readonly fileReadBatchBytes: number;
  readonly maxTextChars: number;
  readonly defaultMaxCreditBytes: number;
  readonly maxPendingChunkBytes: number;
  readonly maxPendingChunks: number;
  readonly maxDuplicateFileSuffix: number;
  readonly downloadUrlRevokeMs: number;
  readonly swReadyTimeoutMs: number;
  readonly swIframeCleanupMs: number;
  readonly maxThumbDim: number;
  readonly maxThumbDataUrlLen: number;
  readonly maxImageThumbSourceBytes: number;
  readonly thumbExtractTimeoutMs: number;
  readonly maxOffersPerSession: number;
  readonly maxInboundMessages: number;
  readonly maxInlineImageDim: number;
  readonly maxInlineImagePixels: number;
  readonly mediaPreviewMaxBytes: number;
  readonly reloadSendCacheMaxBytes: number;
  readonly reloadSendCacheMaxAgeMs: number;
}

export const transferConfig: TransferConfig = {
  creditWaitTimeoutMs: envNumber("VITE_CREDIT_WAIT_TIMEOUT_MS", 15_000),
  recvStallTimeoutMs: envNumber("VITE_RECV_STALL_TIMEOUT_MS", 20_000),
  speedSampleIntervalMs: envNumber("VITE_SPEED_SAMPLE_INTERVAL_MS", 400),
  hashChunkBytes: envNumber("VITE_HASH_CHUNK_BYTES", 1024 * 1024),
  diskWriteBufferBytes: envNumber("VITE_DISK_WRITE_BUFFER_BYTES", 2 * 1024 * 1024),
  fileReadBatchBytes: envNumber("VITE_FILE_READ_BATCH_BYTES", 2 * 1024 * 1024),
  maxTextChars: envNumber("VITE_MAX_TEXT_CHARS", 16_000),
  defaultMaxCreditBytes: envNumber("VITE_DEFAULT_MAX_CREDIT_BYTES", 16 * 1024 * 1024),
  maxPendingChunkBytes: envNumber("VITE_MAX_PENDING_CHUNK_BYTES", 32 * 1024 * 1024),
  maxPendingChunks: envNumber("VITE_MAX_PENDING_CHUNKS", 2048),
  maxDuplicateFileSuffix: envNumber("VITE_MAX_DUPLICATE_FILE_SUFFIX", 9999),
  downloadUrlRevokeMs: envNumber("VITE_DOWNLOAD_URL_REVOKE_MS", 15_000),
  swReadyTimeoutMs: envNumber("VITE_SW_READY_TIMEOUT_MS", 5000),
  swIframeCleanupMs: envNumber("VITE_SW_IFRAME_CLEANUP_MS", 2000),
  maxThumbDim: envNumber("VITE_MAX_THUMB_DIM", 360),
  maxThumbDataUrlLen: envNumber("VITE_MAX_THUMB_DATA_URL_LEN", 48_000),
  maxImageThumbSourceBytes: envNumber("VITE_MAX_IMAGE_THUMB_SOURCE_BYTES", 50 * 1024 * 1024),
  thumbExtractTimeoutMs: envNumber("VITE_THUMB_EXTRACT_TIMEOUT_MS", 4000),
  maxOffersPerSession: envNumber("VITE_MAX_OFFERS_PER_SESSION", 500),
  maxInboundMessages: envNumber("VITE_MAX_INBOUND_MESSAGES", 2000),
  maxInlineImageDim: envNumber("VITE_MAX_INLINE_IMAGE_DIM", 4096),
  maxInlineImagePixels: envNumber("VITE_MAX_INLINE_IMAGE_PIXELS", 16_777_216),
  mediaPreviewMaxBytes: envNumber("VITE_MEDIA_PREVIEW_MAX_BYTES", 100 * 1024 * 1024),
  reloadSendCacheMaxBytes: envNumber("VITE_RELOAD_SEND_CACHE_MAX_BYTES", 256 * 1024 * 1024),
  reloadSendCacheMaxAgeMs: envNumber("VITE_RELOAD_SEND_CACHE_MAX_AGE_MS", 10 * 60 * 1000),
};
