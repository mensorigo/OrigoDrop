import { appConfig } from "@/config/app.config";
import { transferConfig } from "@/config/transfer.config";
import { toHex } from "@/crypto/derive";
import { StreamingSha256 } from "@/crypto/sha256";
import { AppError } from "@/errors/appError";
import { inferMediaMime } from "@/lib/media";
import { MemoryBlobSink } from "@/storage/blob.sink";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";
import { MemoryPreviewSink } from "@/storage/preview.sink";
import { triggerOctetStreamDownload } from "@/storage/sanitize";
import type { FileSink } from "@/storage/sink.interface";
import { createReceiveSink } from "@/storage/sinkFactory";
import { runBatchReceive } from "@/transfer/batchReceiveRunner";
import {
  createBatchTracker,
  normalizeFileId,
  ReceiveOfferCatalog,
  recordBatchOutcome,
  type SaveBatchTracker,
  type SaveResultNotice,
} from "@/transfer/receiveOfferCatalog";
import { TransferSpeedMeter } from "@/transfer/speedMeter";
import { StallWatchdog } from "@/transfer/stallWatchdog";
import {
  FrameType,
  type ChatItem,
  type CreditAckPayload,
  type FileAcceptPayload,
  type FileChatItem,
  type FileCompletePayload,
  type FileMetaPayload,
} from "@/types/protocol";

export type { SaveResultNotice } from "@/transfer/receiveOfferCatalog";

interface ActiveRecvFile {
  meta: FileMetaPayload;
  sink: FileSink;
  hasher: StreamingSha256;
  hashWriter: OrderedChunkWriter;
  resumeOffset: number;
  receivedBytes: number;
  lastAckedBytes: number;
  lastProgress: number;
  speedMeter: TransferSpeedMeter;
  addedMemoryBytes: number;
  batch: SaveBatchTracker;
  isPreview?: boolean;
}

export interface FileReceiverDeps {
  sendControlFrame: (type: FrameType, fileIdBytes: Uint8Array, payloadObj: unknown) => Promise<void>;
  onChatItemAdd: (item: ChatItem) => void;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status" | "speedBytesPerSec" | "previewUrl">>,
  ) => void;
  onSaveResult?: (result: SaveResultNotice) => void;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export class FileReceiver {
  private readonly offers = new ReceiveOfferCatalog();
  private readonly watchdog = new StallWatchdog();
  private activeRecvFiles = new Map<string, ActiveRecvFile>();
  private previewBlobs = new Map<string, { blob: Blob; url: string; size: number }>();
  private openingRecvIds = new Set<string>();
  private sessionMemUsed = 0;

  constructor(private readonly deps: FileReceiverDeps) {}

  private previewCacheBytes(): number {
    let total = 0;
    for (const entry of this.previewBlobs.values()) {
      total += entry.size;
    }
    return total;
  }

  reset(): void {
    this.offers.clear();
    this.watchdog.clearAll();
    for (const recv of this.activeRecvFiles.values()) {
      recv.hashWriter.clear();
      void recv.sink.abort();
    }
    this.activeRecvFiles.clear();
    for (const entry of this.previewBlobs.values()) {
      URL.revokeObjectURL(entry.url);
    }
    this.previewBlobs.clear();
    this.sessionMemUsed = 0;
  }

  failAllActive(): void {
    this.watchdog.clearAll();
    for (const [fileId, recv] of this.activeRecvFiles.entries()) {
      recv.hashWriter.clear();
      void recv.sink.abort();
      if (recv.isPreview) {
        this.deps.onFileItemUpdate(fileId, {
          progress: 0,
          status: "offered",
          speedBytesPerSec: undefined,
        });
      } else {
        this.deps.onFileItemUpdate(fileId, { status: "failed", speedBytesPerSec: undefined });
      }
    }
    this.activeRecvFiles.clear();
    this.sessionMemUsed = this.previewCacheBytes();
  }

  pauseAllActive(): string[] {
    const pausedIds: string[] = [];
    this.watchdog.clearAll();
    for (const [fileId, recv] of this.activeRecvFiles.entries()) {
      recv.hashWriter.clear();
      if (recv.isPreview) {
        void recv.sink.abort();
        this.deps.onFileItemUpdate(fileId, {
          progress: 0,
          status: "offered",
          speedBytesPerSec: undefined,
        });
      } else {
        pausedIds.push(fileId);
        void (recv.sink.pause ? recv.sink.pause() : recv.sink.abort());
        this.deps.onFileItemUpdate(fileId, { speedBytesPerSec: undefined });
      }
    }
    this.activeRecvFiles.clear();
    this.sessionMemUsed = this.previewCacheBytes();
    return pausedIds;
  }

  getOfferedFiles(): FileMetaPayload[] {
    return this.offers.list();
  }

  restoreOfferedFiles(offers: FileMetaPayload[]): void {
    this.offers.restoreAll(offers);
  }

  getActiveFileIds(): string[] {
    const ids: string[] = [];
    for (const [id, recv] of this.activeRecvFiles.entries()) {
      if (!recv.isPreview) ids.push(id);
    }
    return ids;
  }

  getActiveMemoryBytes(): number {
    let total = this.previewCacheBytes();
    for (const recv of this.activeRecvFiles.values()) {
      if (recv.sink instanceof MemoryBlobSink || recv.sink instanceof MemoryPreviewSink) {
        total += recv.sink.bytesWritten();
      }
    }
    return total;
  }

  discard(fileId: string): void {
    const normalizedId = normalizeFileId(fileId) ?? fileId;
    this.offers.delete(normalizedId);
    if (this.activeRecvFiles.has(normalizedId)) {
      void this.cleanupRecv(normalizedId, true);
    }
    const cached = this.previewBlobs.get(normalizedId);
    if (cached) {
      URL.revokeObjectURL(cached.url);
      this.previewBlobs.delete(normalizedId);
      this.sessionMemUsed = Math.max(0, this.sessionMemUsed - cached.size);
    }
  }

  handleOfferMeta(meta: FileMetaPayload): void {
    this.deps.onChatItemAdd(this.offers.registerOffer(meta));
  }

  async previewFile(fileId: string): Promise<void> {
    const normalizedId = normalizeFileId(fileId) ?? fileId;
    if (
      this.previewBlobs.has(normalizedId) ||
      this.activeRecvFiles.has(normalizedId) ||
      this.openingRecvIds.has(normalizedId)
    ) {
      return;
    }
    const meta = this.offers.get(normalizedId);
    if (!meta) return;
    if (meta.size > transferConfig.mediaPreviewMaxBytes) {
      throw new AppError("ERR_FRAME_TOO_LARGE", true, "Media exceeds preview size limit");
    }
    if (this.sessionMemUsed + meta.size > appConfig.sessionMemoryMaxBytes) {
      throw new AppError("ERR_STORAGE_FAILED", true, "Session memory limit exceeded");
    }
    this.openingRecvIds.add(normalizedId);
    try {
      const sink = new MemoryPreviewSink(transferConfig.mediaPreviewMaxBytes);
      const batch = createBatchTracker(1, false);
      await this.startWithSink(meta, sink, meta.size, batch, true);
    } finally {
      this.openingRecvIds.delete(normalizedId);
    }
  }

  async acceptFile(fileId: string, options?: { skipFilePicker?: boolean }): Promise<void> {
    const normalizedId = normalizeFileId(fileId) ?? fileId;
    if (this.activeRecvFiles.has(normalizedId) || this.openingRecvIds.has(normalizedId)) return;
    const meta = this.offers.get(normalizedId);
    if (!meta) return;
    const cached = this.previewBlobs.get(normalizedId);
    if (cached) {
      triggerOctetStreamDownload([cached.blob], meta.name);
      this.offers.delete(normalizedId);
      this.deps.onFileItemUpdate(normalizedId, {
        progress: 100,
        status: "completed",
        speedBytesPerSec: undefined,
      });
      this.deps.onSaveResult?.({
        id: crypto.randomUUID(),
        succeeded: 1,
        failed: 0,
        total: 1,
        isDirectory: false,
      });
      return;
    }
    this.openingRecvIds.add(normalizedId);
    try {
      await this.openSinkAndStart(meta, undefined, options);
    } finally {
      this.openingRecvIds.delete(normalizedId);
    }
  }

  async acceptFiles(fileIds: string[]): Promise<void> {
    const metas: FileMetaPayload[] = [];
    const reservedIds: string[] = [];
    let instantSavedCount = 0;
    for (const id of fileIds) {
      const normalizedId = normalizeFileId(id) ?? id;
      if (this.activeRecvFiles.has(normalizedId) || this.openingRecvIds.has(normalizedId)) continue;
      const meta = this.offers.get(normalizedId);
      if (!meta) continue;
      const cached = this.previewBlobs.get(normalizedId);
      if (cached) {
        triggerOctetStreamDownload([cached.blob], meta.name);
        this.offers.delete(normalizedId);
        this.deps.onFileItemUpdate(normalizedId, {
          progress: 100,
          status: "completed",
          speedBytesPerSec: undefined,
        });
        instantSavedCount += 1;
        continue;
      }
      this.openingRecvIds.add(normalizedId);
      reservedIds.push(normalizedId);
      metas.push(meta);
    }
    if (metas.length === 0) {
      if (instantSavedCount > 0) {
        this.deps.onSaveResult?.({
          id: crypto.randomUUID(),
          succeeded: instantSavedCount,
          failed: 0,
          total: instantSavedCount,
          isDirectory: false,
        });
      }
      return;
    }
    try {
      await runBatchReceive(metas, {
        openSinkAndStart: (meta, batch) => this.openSinkAndStart(meta, batch),
        startWithSink: (meta, sink, addedMem, batch) =>
          this.startWithSink(meta, sink, addedMem, batch),
        onFileItemUpdate: this.deps.onFileItemUpdate,
        onSaveResult: this.deps.onSaveResult,
      });
    } finally {
      for (const id of reservedIds) {
        this.openingRecvIds.delete(id);
      }
    }
  }

  async handleChunk(seq: number, fileIdBytes: Uint8Array, plaintext: Uint8Array): Promise<void> {
    const fileIdHex = toHex(fileIdBytes);
    const recv = this.activeRecvFiles.get(fileIdHex);
    if (!recv) return;

    const writtenBefore = recv.sink.bytesWritten();
    if (!Number.isSafeInteger(seq) || seq < 0 || writtenBefore + plaintext.byteLength > recv.meta.size) {
      await this.cleanupRecv(fileIdHex, true);
      if (recv.isPreview) {
        this.deps.onFileItemUpdate(fileIdHex, {
          progress: 0,
          status: "offered",
          speedBytesPerSec: undefined,
        });
      } else {
        this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
        recordBatchOutcome(recv.batch, false, this.deps.onSaveResult);
      }
      throw new AppError("ERR_FRAME_TOO_LARGE", true, "Received bytes exceed declared file size");
    }
    try {
      await recv.sink.writeChunk(seq, plaintext);
      await recv.hashWriter.push(seq, plaintext);
    } catch (err) {
      await this.cleanupRecv(fileIdHex, true);
      if (recv.isPreview) {
        this.deps.onFileItemUpdate(fileIdHex, {
          progress: 0,
          status: "offered",
          speedBytesPerSec: undefined,
        });
      } else {
        this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
        recordBatchOutcome(recv.batch, false, this.deps.onSaveResult);
      }
      throw err;
    }
    const written = recv.sink.bytesWritten();
    if (written > recv.meta.size) {
      await this.cleanupRecv(fileIdHex, true);
      if (recv.isPreview) {
        this.deps.onFileItemUpdate(fileIdHex, {
          progress: 0,
          status: "offered",
          speedBytesPerSec: undefined,
        });
      } else {
        this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
        recordBatchOutcome(recv.batch, false, this.deps.onSaveResult);
      }
      throw new AppError("ERR_FRAME_TOO_LARGE", true, "Received bytes exceed declared file size");
    }
    recv.receivedBytes += Math.max(0, written - writtenBefore);
    this.watchdog.arm(fileIdHex, () => void this.handleStallTimeout(fileIdHex));
    const speed = recv.speedMeter.sample(written);
    const progress = recv.meta.size > 0 ? Math.round((written / recv.meta.size) * 100) : 100;
    if (progress !== recv.lastProgress || speed.updated) {
      recv.lastProgress = progress;
      this.deps.onFileItemUpdate(fileIdHex, {
        progress,
        ...(speed.bytesPerSec ? { speedBytesPerSec: speed.bytesPerSec } : {}),
      });
    }

    if (written - recv.lastAckedBytes >= appConfig.creditStepBytes) {
      const delta = written - recv.lastAckedBytes;
      recv.lastAckedBytes = written;
      await this.deps.sendControlFrame(FrameType.CreditAck, fileIdBytes, {
        fileId: fileIdHex,
        ackOffset: written,
        creditBytes: delta,
      } satisfies CreditAckPayload);
    }
  }

  async handleComplete(comp: FileCompletePayload): Promise<void> {
    const normalizedId = normalizeFileId(comp.fileId) ?? comp.fileId;
    const recv = this.activeRecvFiles.get(normalizedId);
    if (!recv) return;

    let savedOk = false;
    let previewCached = false;
    try {
      const sizeOk =
        comp.totalBytes === recv.meta.size && recv.sink.bytesWritten() === recv.meta.size;
      let shaOk = true;
      if (sizeOk && comp.sha256) {
        const expected = comp.sha256.toLowerCase();
        const actual =
          recv.resumeOffset > 0 && recv.sink.computeSha256
            ? await recv.sink.computeSha256()
            : recv.hasher.digestHex();
        shaOk = actual === expected;
      }
      if (!sizeOk || !shaOk) {
        await recv.sink.abort();
        if (recv.isPreview) {
          this.deps.onFileItemUpdate(normalizedId, {
            progress: 0,
            status: "offered",
            speedBytesPerSec: undefined,
          });
        } else {
          this.deps.onFileItemUpdate(normalizedId, {
            status: "failed",
            speedBytesPerSec: undefined,
          });
        }
      } else if (recv.isPreview && recv.sink instanceof MemoryPreviewSink) {
        const mime = inferMediaMime(recv.meta.name, recv.meta.mediaKind);
        const blob = recv.sink.toBlob(mime);
        await recv.sink.close();
        const url = URL.createObjectURL(blob);
        this.previewBlobs.set(normalizedId, { blob, url, size: recv.meta.size });
        previewCached = true;
        this.deps.onFileItemUpdate(normalizedId, {
          previewUrl: url,
          progress: 0,
          status: "offered",
          speedBytesPerSec: undefined,
        });
      } else {
        await recv.sink.close();
        savedOk = true;
        this.deps.onFileItemUpdate(normalizedId, {
          progress: 100,
          status: "completed",
          speedBytesPerSec: undefined,
        });
      }
    } catch (err) {
      if (recv.isPreview) {
        this.deps.onFileItemUpdate(normalizedId, {
          progress: 0,
          status: "offered",
          speedBytesPerSec: undefined,
        });
      } else {
        this.deps.onFileItemUpdate(normalizedId, { status: "failed", speedBytesPerSec: undefined });
      }
      throw err;
    } finally {
      this.watchdog.clear(normalizedId);
      recv.hashWriter.clear();
      if (!previewCached) {
        this.sessionMemUsed = Math.max(0, this.sessionMemUsed - recv.addedMemoryBytes);
      }
      this.activeRecvFiles.delete(normalizedId);
      if (!recv.isPreview) {
        if (savedOk) {
          this.offers.delete(normalizedId);
        }
        recordBatchOutcome(recv.batch, savedOk, this.deps.onSaveResult);
      }
    }
  }

  private async openSinkAndStart(
    meta: FileMetaPayload,
    sharedBatch?: SaveBatchTracker,
    options?: { skipFilePicker?: boolean },
  ): Promise<void> {
    const { sink, addedMemoryBytes, savedLocation } = await createReceiveSink(
      meta,
      this.sessionMemUsed,
      options,
    );
    const batch = sharedBatch ?? createBatchTracker(1, false, savedLocation);
    await this.startWithSink(meta, sink, addedMemoryBytes, batch);
  }

  private async startWithSink(
    meta: FileMetaPayload,
    sink: FileSink,
    addedMemoryBytes: number,
    batch: SaveBatchTracker,
    isPreview = false,
  ): Promise<void> {
    const fileIdBytes = hexToBytes(meta.fileId);
    const resumeOffset = sink.initialBytes ?? 0;
    const initialProgress = meta.size > 0 ? Math.round((resumeOffset / meta.size) * 100) : 0;
    this.sessionMemUsed += addedMemoryBytes;
    const hasher = new StreamingSha256();
    const hashWriter = new OrderedChunkWriter((chunk) => {
      hasher.update(chunk);
    });
    const recv: ActiveRecvFile = {
      meta,
      sink,
      hasher,
      hashWriter,
      resumeOffset,
      receivedBytes: resumeOffset,
      lastAckedBytes: resumeOffset,
      lastProgress: initialProgress,
      speedMeter: new TransferSpeedMeter(resumeOffset),
      addedMemoryBytes,
      batch,
      isPreview,
    };
    this.activeRecvFiles.set(meta.fileId, recv);
    this.deps.onFileItemUpdate(meta.fileId, { progress: initialProgress, status: "transferring" });
    try {
      await this.deps.sendControlFrame(FrameType.FileAccept, fileIdBytes, {
        fileId: meta.fileId,
        ...(resumeOffset > 0 ? { resumeOffset } : {}),
      } satisfies FileAcceptPayload);
      this.watchdog.arm(meta.fileId, () => void this.handleStallTimeout(meta.fileId));
    } catch (err) {
      await this.cleanupRecv(meta.fileId, true);
      this.deps.onFileItemUpdate(meta.fileId, { status: "offered" });
      throw err;
    }
  }

  private async handleStallTimeout(fileIdHex: string): Promise<void> {
    const recv = this.activeRecvFiles.get(fileIdHex);
    if (!recv) return;
    await this.cleanupRecv(fileIdHex, true);
    if (recv.isPreview) {
      this.deps.onFileItemUpdate(fileIdHex, {
        progress: 0,
        status: "offered",
        speedBytesPerSec: undefined,
      });
    } else {
      this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      recordBatchOutcome(recv.batch, false, this.deps.onSaveResult);
    }
  }

  private async cleanupRecv(fileIdHex: string, abortSink: boolean): Promise<void> {
    const recv = this.activeRecvFiles.get(fileIdHex);
    if (!recv) return;
    this.watchdog.clear(fileIdHex);
    recv.hashWriter.clear();
    this.activeRecvFiles.delete(fileIdHex);
    this.sessionMemUsed = Math.max(0, this.sessionMemUsed - recv.addedMemoryBytes);
    if (abortSink) {
      await recv.sink.abort();
    }
  }
}
