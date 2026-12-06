import { appConfig } from "@/config/app.config";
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
    if (!Number.isFinite(meta.size) || meta.size < 0 || meta.size > appConfig.maxFileBytes) {
      throw new AppError("ERR_FRAME_TOO_LARGE", true, "Invalid or oversized file offer");
    }
    const sanitizedName = sanitizeFilename(meta.name);
    meta.name = sanitizedName;
    this.offers.set(meta.fileId, meta);
    const safeThumbnail = isSafeThumbnailDataUrl(meta.thumbnail) ? meta.thumbnail : undefined;
    const safeMediaKind =
      meta.mediaKind === "image" || meta.mediaKind === "video" ? meta.mediaKind : undefined;
    const safeDuration =
      typeof meta.duration === "number" && Number.isFinite(meta.duration) && meta.duration > 0
        ? Math.round(meta.duration)
        : undefined;
    return {
      id: meta.fileId,
      sender: "peer",
      kind: "file",
      fileId: meta.fileId,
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
      if (
        meta &&
        typeof meta.fileId === "string" &&
        meta.fileId &&
        typeof meta.name === "string" &&
        typeof meta.size === "number" &&
        Number.isFinite(meta.size) &&
        meta.size >= 0 &&
        meta.size <= appConfig.maxFileBytes
      ) {
        this.offers.set(meta.fileId, {
          ...meta,
          name: sanitizeFilename(meta.name),
        });
      }
    }
  }
}
