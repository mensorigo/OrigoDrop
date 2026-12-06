import { appConfig } from "@/config/app.config";
import { toHex } from "@/crypto/derive";
import { StreamingSha256 } from "@/crypto/sha256";
import { AppError } from "@/errors/appError";
import { MemoryBlobSink } from "@/storage/blob.sink";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";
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
}

export interface FileReceiverDeps {
  sendControlFrame: (type: FrameType, fileIdBytes: Uint8Array, payloadObj: unknown) => Promise<void>;
  onChatItemAdd: (item: ChatItem) => void;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status" | "speedBytesPerSec">>,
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
  private openingRecvIds = new Set<string>();
  private sessionMemUsed = 0;

  constructor(private readonly deps: FileReceiverDeps) {}

  reset(): void {
    this.offers.clear();
    this.watchdog.clearAll();
    for (const recv of this.activeRecvFiles.values()) {
      recv.hashWriter.clear();
      void recv.sink.abort();
    }
    this.activeRecvFiles.clear();
    this.sessionMemUsed = 0;
  }

  failAllActive(): void {
    this.watchdog.clearAll();
    for (const [fileId, recv] of this.activeRecvFiles.entries()) {
      recv.hashWriter.clear();
      void recv.sink.abort();
      this.deps.onFileItemUpdate(fileId, { status: "failed", speedBytesPerSec: undefined });
    }
    this.activeRecvFiles.clear();
    this.sessionMemUsed = 0;
  }

  pauseAllActive(): string[] {
    const pausedIds: string[] = [];
    this.watchdog.clearAll();
    for (const [fileId, recv] of this.activeRecvFiles.entries()) {
      pausedIds.push(fileId);
      recv.hashWriter.clear();
      void (recv.sink.pause ? recv.sink.pause() : recv.sink.abort());
      this.deps.onFileItemUpdate(fileId, { speedBytesPerSec: undefined });
    }
    this.activeRecvFiles.clear();
    this.sessionMemUsed = 0;
    return pausedIds;
  }

  getOfferedFiles(): FileMetaPayload[] {
    return this.offers.list();
  }

  restoreOfferedFiles(offers: FileMetaPayload[]): void {
    this.offers.restoreAll(offers);
  }

  getActiveFileIds(): string[] {
    return Array.from(this.activeRecvFiles.keys());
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
    const normalizedId = normalizeFileId(fileId) ?? fileId;
    this.offers.delete(normalizedId);
    if (this.activeRecvFiles.has(normalizedId)) {
      void this.cleanupRecv(normalizedId, true);
    }
  }

  handleOfferMeta(meta: FileMetaPayload): void {
    this.deps.onChatItemAdd(this.offers.registerOffer(meta));
  }

  async acceptFile(fileId: string, options?: { skipFilePicker?: boolean }): Promise<void> {
    const normalizedId = normalizeFileId(fileId) ?? fileId;
    if (this.activeRecvFiles.has(normalizedId) || this.openingRecvIds.has(normalizedId)) return;
    const meta = this.offers.get(normalizedId);
    if (!meta) return;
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
    for (const id of fileIds) {
      const normalizedId = normalizeFileId(id) ?? id;
      if (this.activeRecvFiles.has(normalizedId) || this.openingRecvIds.has(normalizedId)) continue;
      const meta = this.offers.get(normalizedId);
      if (meta) {
        this.openingRecvIds.add(normalizedId);
        reservedIds.push(normalizedId);
        metas.push(meta);
      }
    }
    if (metas.length === 0) return;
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
    try {
      await recv.sink.writeChunk(seq, plaintext);
      await recv.hashWriter.push(seq, plaintext);
    } catch (err) {
      await this.cleanupRecv(fileIdHex, true);
      this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      recordBatchOutcome(recv.batch, false, this.deps.onSaveResult);
      throw err;
    }
    const written = recv.sink.bytesWritten();
    if (written > recv.meta.size) {
      await this.cleanupRecv(fileIdHex, true);
      this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      recordBatchOutcome(recv.batch, false, this.deps.onSaveResult);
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
        this.deps.onFileItemUpdate(normalizedId, { status: "failed", speedBytesPerSec: undefined });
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
      this.deps.onFileItemUpdate(normalizedId, { status: "failed", speedBytesPerSec: undefined });
      throw err;
    } finally {
      this.watchdog.clear(normalizedId);
      recv.hashWriter.clear();
      this.sessionMemUsed = Math.max(0, this.sessionMemUsed - recv.addedMemoryBytes);
      this.activeRecvFiles.delete(normalizedId);
      if (savedOk) {
        this.offers.delete(normalizedId);
      }
      recordBatchOutcome(recv.batch, savedOk, this.deps.onSaveResult);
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
    this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
    recordBatchOutcome(recv.batch, false, this.deps.onSaveResult);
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
