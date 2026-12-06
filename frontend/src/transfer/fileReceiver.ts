import { appConfig } from "@/config/app.config";
import { transferConfig } from "@/config/transfer.config";
import { toHex } from "@/crypto/derive";
import { StreamingSha256 } from "@/crypto/sha256";
import { AppError } from "@/errors/appError";
import { MemoryBlobSink } from "@/storage/blob.sink";
import { FileSystemAccessSink } from "@/storage/fsa.sink";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";
import { sanitizeFilename } from "@/storage/sanitize";
import {
  supportsDirectoryPicker,
  type FileSink,
  type SavePickerWindow,
} from "@/storage/sink.interface";
import { createReceiveSink } from "@/storage/sinkFactory";
import { isSafeThumbnailDataUrl } from "@/transfer/mediaThumbnail";
import {
  FrameType,
  type ChatItem,
  type CreditAckPayload,
  type FileAcceptPayload,
  type FileChatItem,
  type FileCompletePayload,
  type FileMetaPayload,
} from "@/types/protocol";

export interface SaveResultNotice {
  id: string;
  succeeded: number;
  failed: number;
  total: number;
  location?: string;
  isDirectory: boolean;
}

interface SaveBatchTracker {
  total: number;
  succeeded: number;
  failed: number;
  location?: string;
  isDirectory: boolean;
  reported: boolean;
}

interface ActiveRecvFile {
  meta: FileMetaPayload;
  sink: FileSink;
  hasher: StreamingSha256;
  hashWriter: OrderedChunkWriter;
  receivedBytes: number;
  lastAckedBytes: number;
  lastProgress: number;
  addedMemoryBytes: number;
  batch: SaveBatchTracker;
  stallTimer: ReturnType<typeof setTimeout> | null;
}

export interface FileReceiverDeps {
  sendControlFrame: (type: FrameType, fileIdBytes: Uint8Array, payloadObj: unknown) => Promise<void>;
  onChatItemAdd: (item: ChatItem) => void;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status">>,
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
  private offeredFiles = new Map<string, FileMetaPayload>();
  private activeRecvFiles = new Map<string, ActiveRecvFile>();
  private sessionMemUsed = 0;

  constructor(private readonly deps: FileReceiverDeps) {}

  reset(): void {
    this.offeredFiles.clear();
    for (const recv of this.activeRecvFiles.values()) {
      this.clearStallTimer(recv);
      recv.hashWriter.clear();
      void recv.sink.abort();
    }
    this.activeRecvFiles.clear();
    this.sessionMemUsed = 0;
  }

  failAllActive(): void {
    for (const [fileId, recv] of this.activeRecvFiles.entries()) {
      this.clearStallTimer(recv);
      recv.hashWriter.clear();
      void recv.sink.abort();
      this.deps.onFileItemUpdate(fileId, { status: "failed" });
    }
    this.activeRecvFiles.clear();
    this.sessionMemUsed = 0;
  }

  getActiveMemoryBytes(): number {
    let total = 0;
    for (const recv of this.activeRecvFiles.values()) {
      if (recv.sink instanceof MemoryBlobSink) {
        total += recv.sink.bytesWritten();
      }
    }
    return total;
  }

  discard(fileId: string): void {
    this.offeredFiles.delete(fileId);
    if (this.activeRecvFiles.has(fileId)) {
      void this.cleanupRecv(fileId, true);
    }
  }

  handleOfferMeta(meta: FileMetaPayload): void {
    if (!Number.isFinite(meta.size) || meta.size < 0 || meta.size > appConfig.maxFileBytes) {
      throw new AppError("ERR_FRAME_TOO_LARGE", true, "Invalid or oversized file offer");
    }
    meta.name = sanitizeFilename(meta.name);
    this.offeredFiles.set(meta.fileId, meta);
    const safeThumbnail = isSafeThumbnailDataUrl(meta.thumbnail) ? meta.thumbnail : undefined;
    const safeMediaKind =
      meta.mediaKind === "image" || meta.mediaKind === "video" ? meta.mediaKind : undefined;
    const safeDuration =
      typeof meta.duration === "number" && Number.isFinite(meta.duration) && meta.duration > 0
        ? Math.round(meta.duration)
        : undefined;
    this.deps.onChatItemAdd({
      id: meta.fileId,
      sender: "peer",
      kind: "file",
      fileId: meta.fileId,
      name: meta.name,
      size: meta.size,
      progress: 0,
      status: "offered",
      thumbnail: safeThumbnail,
      mediaKind: safeMediaKind,
      duration: safeDuration,
      timestamp: Date.now(),
      read: false,
    });
  }

  async acceptFile(fileId: string): Promise<void> {
    if (this.activeRecvFiles.has(fileId)) return;
    const meta = this.offeredFiles.get(fileId);
    if (!meta) return;
    await this.openSinkAndStart(meta);
  }

  async acceptFiles(fileIds: string[]): Promise<void> {
    const metas: FileMetaPayload[] = [];
    for (const id of fileIds) {
      if (this.activeRecvFiles.has(id)) continue;
      const meta = this.offeredFiles.get(id);
      if (meta) metas.push(meta);
    }
    if (metas.length === 0) return;
    if (metas.length === 1) {
      await this.openSinkAndStart(metas[0]);
      return;
    }

    if (supportsDirectoryPicker()) {
      const dirPicker = (window as SavePickerWindow).showDirectoryPicker!;
      const dirHandle = await dirPicker({ mode: "readwrite" });
      const usedNames = new Set<string>();
      const batch: SaveBatchTracker = {
        total: metas.length,
        succeeded: 0,
        failed: 0,
        location: dirHandle.name,
        isDirectory: true,
        reported: false,
      };
      for (const meta of metas) {
        try {
          const sink = await FileSystemAccessSink.createInDirectory(
            dirHandle,
            meta.name,
            usedNames,
          );
          await this.startWithSink(meta, sink, 0, batch);
        } catch {
          this.recordBatchOutcome(batch, false);
          this.deps.onFileItemUpdate(meta.fileId, { status: "failed" });
        }
      }
      return;
    }

    const fallbackBatch: SaveBatchTracker = {
      total: metas.length,
      succeeded: 0,
      failed: 0,
      isDirectory: false,
      reported: false,
    };
    for (const meta of metas) {
      try {
        await this.openSinkAndStart(meta, fallbackBatch);
      } catch {
        this.recordBatchOutcome(fallbackBatch, false);
        this.deps.onFileItemUpdate(meta.fileId, { status: "failed" });
      }
    }
  }

  async handleChunk(seq: number, fileIdBytes: Uint8Array, plaintext: Uint8Array): Promise<void> {
    const fileIdHex = toHex(fileIdBytes);
    const recv = this.activeRecvFiles.get(fileIdHex);
    if (!recv) return;

    if (recv.receivedBytes + plaintext.byteLength > recv.meta.size) {
      await this.cleanupRecv(fileIdHex, true);
      this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      this.recordBatchOutcome(recv.batch, false);
      throw new AppError("ERR_FRAME_TOO_LARGE", true, "Received bytes exceed declared file size");
    }

    try {
      await recv.sink.writeChunk(seq, plaintext);
      await recv.hashWriter.push(seq, plaintext);
    } catch (err) {
      await this.cleanupRecv(fileIdHex, true);
      this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      this.recordBatchOutcome(recv.batch, false);
      throw err;
    }
    recv.receivedBytes += plaintext.byteLength;
    this.armStallTimer(fileIdHex, recv);

    const written = recv.sink.bytesWritten();
    const progress = recv.meta.size > 0 ? Math.round((written / recv.meta.size) * 100) : 100;
    if (progress !== recv.lastProgress) {
      recv.lastProgress = progress;
      this.deps.onFileItemUpdate(fileIdHex, { progress });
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
    const recv = this.activeRecvFiles.get(comp.fileId);
    if (!recv) return;

    let savedOk = false;
    try {
      const shaOk = !comp.sha256 || recv.hasher.digestHex() === comp.sha256;
      if (
        comp.totalBytes !== recv.meta.size ||
        recv.sink.bytesWritten() !== recv.meta.size ||
        !shaOk
      ) {
        await recv.sink.abort();
        this.deps.onFileItemUpdate(comp.fileId, { status: "failed" });
      } else {
        await recv.sink.close();
        savedOk = true;
        this.deps.onFileItemUpdate(comp.fileId, { progress: 100, status: "completed" });
      }
    } catch (err) {
      this.deps.onFileItemUpdate(comp.fileId, { status: "failed" });
      throw err;
    } finally {
      this.clearStallTimer(recv);
      recv.hashWriter.clear();
      this.sessionMemUsed = Math.max(0, this.sessionMemUsed - recv.addedMemoryBytes);
      this.activeRecvFiles.delete(comp.fileId);
      if (savedOk) {
        this.offeredFiles.delete(comp.fileId);
      }
      this.recordBatchOutcome(recv.batch, savedOk);
    }
  }

  private async openSinkAndStart(
    meta: FileMetaPayload,
    sharedBatch?: SaveBatchTracker,
  ): Promise<void> {
    const { sink, addedMemoryBytes, savedLocation } = await createReceiveSink(
      meta,
      this.sessionMemUsed,
    );
    const batch: SaveBatchTracker = sharedBatch ?? {
      total: 1,
      succeeded: 0,
      failed: 0,
      location: savedLocation,
      isDirectory: false,
      reported: false,
    };
    await this.startWithSink(meta, sink, addedMemoryBytes, batch);
  }

  private async startWithSink(
    meta: FileMetaPayload,
    sink: FileSink,
    addedMemoryBytes: number,
    batch: SaveBatchTracker,
  ): Promise<void> {
    const fileIdBytes = hexToBytes(meta.fileId);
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
      receivedBytes: 0,
      lastAckedBytes: 0,
      lastProgress: 0,
      addedMemoryBytes,
      batch,
      stallTimer: null,
    };
    this.activeRecvFiles.set(meta.fileId, recv);
    this.deps.onFileItemUpdate(meta.fileId, { progress: 0, status: "transferring" });
    try {
      await this.deps.sendControlFrame(FrameType.FileAccept, fileIdBytes, {
        fileId: meta.fileId,
      } satisfies FileAcceptPayload);
      this.armStallTimer(meta.fileId, recv);
    } catch (err) {
      await this.cleanupRecv(meta.fileId, true);
      this.deps.onFileItemUpdate(meta.fileId, { status: "offered" });
      throw err;
    }
  }

  private recordBatchOutcome(batch: SaveBatchTracker, ok: boolean): void {
    if (ok) {
      batch.succeeded += 1;
    } else {
      batch.failed += 1;
    }
    if (!batch.reported && batch.succeeded + batch.failed >= batch.total) {
      batch.reported = true;
      this.deps.onSaveResult?.({
        id: crypto.randomUUID(),
        succeeded: batch.succeeded,
        failed: batch.failed,
        total: batch.total,
        location: batch.location,
        isDirectory: batch.isDirectory,
      });
    }
  }

  private armStallTimer(fileIdHex: string, recv: ActiveRecvFile): void {
    this.clearStallTimer(recv);
    recv.stallTimer = setTimeout(() => {
      recv.stallTimer = null;
      void this.handleStallTimeout(fileIdHex);
    }, transferConfig.recvStallTimeoutMs);
  }

  private clearStallTimer(recv: ActiveRecvFile): void {
    if (recv.stallTimer !== null) {
      clearTimeout(recv.stallTimer);
      recv.stallTimer = null;
    }
  }

  private async handleStallTimeout(fileIdHex: string): Promise<void> {
    const recv = this.activeRecvFiles.get(fileIdHex);
    if (!recv) return;
    await this.cleanupRecv(fileIdHex, true);
    this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
    this.recordBatchOutcome(recv.batch, false);
  }

  private async cleanupRecv(fileIdHex: string, abortSink: boolean): Promise<void> {
    const recv = this.activeRecvFiles.get(fileIdHex);
    if (!recv) return;
    this.clearStallTimer(recv);
    recv.hashWriter.clear();
    this.activeRecvFiles.delete(fileIdHex);
    this.sessionMemUsed = Math.max(0, this.sessionMemUsed - recv.addedMemoryBytes);
    if (abortSink) {
      await recv.sink.abort();
    }
  }
}
