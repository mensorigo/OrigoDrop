import { appConfig } from "@/config/app.config";
import { transferConfig } from "@/config/transfer.config";
import { AppError } from "@/errors/appError";
import { sanitizeFilename } from "@/storage/sanitize";
import { isSafeThumbnailDataUrl } from "@/transfer/mediaThumbnail";
import type { ChatItem, FileMetaPayload } from "@/types/protocol";

export interface SaveResultNotice {
  id: string;
  succeeded: number;
  failed: number;
  total: number;
  location?: string;
  isDirectory: boolean;
}

export interface SaveBatchTracker {
  total: number;
  succeeded: number;
  failed: number;
  location?: string;
  isDirectory: boolean;
  reported: boolean;
}

export function createBatchTracker(
  total: number,
  isDirectory: boolean,
  location?: string,
): SaveBatchTracker {
  return {
    total,
    succeeded: 0,
    failed: 0,
    location,
    isDirectory,
    reported: false,
  };
}

export function recordBatchOutcome(
  batch: SaveBatchTracker,
  ok: boolean,
  onSaveResult?: (result: SaveResultNotice) => void,
): void {
  if (ok) {
    batch.succeeded += 1;
  } else {
    batch.failed += 1;
  }
  if (!batch.reported && batch.succeeded + batch.failed >= batch.total) {
    batch.reported = true;
    onSaveResult?.({
      id: crypto.randomUUID(),
      succeeded: batch.succeeded,
      failed: batch.failed,
      total: batch.total,
      location: batch.location,
      isDirectory: batch.isDirectory,
    });
  }
}

const FILE_ID_HEX_RE = /^[0-9a-fA-F]{32}$/;

export function normalizeFileId(raw: string): string | null {
  if (typeof raw !== "string" || !FILE_ID_HEX_RE.test(raw)) {
    return null;
  }
  return raw.toLowerCase();
}

export class ReceiveOfferCatalog {
  private readonly offers = new Map<string, FileMetaPayload>();

  clear(): void {
    this.offers.clear();
  }

  get(fileId: string): FileMetaPayload | undefined {
    return this.offers.get(fileId);
  }

  delete(fileId: string): void {
    this.offers.delete(fileId);
  }

  list(): FileMetaPayload[] {
    return Array.from(this.offers.values());
  }

  registerOffer(meta: FileMetaPayload): ChatItem {
    const normalizedId = normalizeFileId(meta.fileId);
    if (!normalizedId) {
      throw new AppError("ERR_BAD_REQUEST", true, "Invalid fileId format");
    }
    if (!Number.isSafeInteger(meta.size) || meta.size < 0 || meta.size > appConfig.maxFileBytes) {
      throw new AppError("ERR_FRAME_TOO_LARGE", true, "Invalid or oversized file offer");
    }
    if (!this.offers.has(normalizedId) && this.offers.size >= transferConfig.maxOffersPerSession) {
      throw new AppError("ERR_QUOTA_EXCEEDED", true, "Session file offer limit exceeded");
    }
    const sanitizedName = sanitizeFilename(meta.name);
    meta.fileId = normalizedId;
    meta.name = sanitizedName;
    this.offers.set(normalizedId, meta);
    const safeThumbnail = isSafeThumbnailDataUrl(meta.thumbnail) ? meta.thumbnail : undefined;
    const safeMediaKind =
      meta.mediaKind === "image" || meta.mediaKind === "video" ? meta.mediaKind : undefined;
    const safeDuration =
      typeof meta.duration === "number" && Number.isFinite(meta.duration) && meta.duration > 0
        ? Math.round(meta.duration)
        : undefined;
    return {
      id: normalizedId,
      sender: "peer",
      kind: "file",
      fileId: normalizedId,
      name: sanitizedName,
      size: meta.size,
      progress: 0,
      status: "offered",
      thumbnail: safeThumbnail,
      mediaKind: safeMediaKind,
      duration: safeDuration,
      timestamp: Date.now(),
      read: false,
    };
  }

  restoreAll(offers: FileMetaPayload[]): void {
    for (const meta of offers) {
      const normalizedId = meta ? normalizeFileId(meta.fileId) : null;
      if (
        normalizedId &&
        typeof meta.name === "string" &&
        typeof meta.size === "number" &&
        Number.isSafeInteger(meta.size) &&
        meta.size >= 0 &&
        meta.size <= appConfig.maxFileBytes
      ) {
        this.offers.set(normalizedId, {
          ...meta,
          fileId: normalizedId,
          name: sanitizeFilename(meta.name),
        });
      }
    }
  }
}
