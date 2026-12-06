import { appConfig } from "@/config/app.config";
import { transferConfig } from "@/config/transfer.config";
import { SessionCipher } from "@/crypto/cipher";
import { toHex } from "@/crypto/derive";
import { StreamingSha256 } from "@/crypto/sha256";
import { AppError, normalizeError } from "@/errors/appError";
import { sanitizeFilename } from "@/storage/sanitize";
import { CreditWindow } from "@/transfer/creditWindow";
import { extractMediaThumbnail } from "@/transfer/mediaThumbnail";
import { TransferSpeedMeter } from "@/transfer/speedMeter";
import type { TransportChannel } from "@/transport/channel.interface";
import {
  FrameType,
  type ChatItem,
  type FileChatItem,
  type FileCompletePayload,
  type FileMetaPayload,
} from "@/types/protocol";

interface ActiveSendFile {
  file: File;
  fileIdBytes: Uint8Array;
  fileIdHex: string;
  credits: CreditWindow;
  pumping: boolean;
  paused: boolean;
}

export interface FileSenderDeps {
  getChannel: () => TransportChannel | null;
  getCipher: () => SessionCipher | null;
  sendControlFrame: (
    type: FrameType,
    fileIdBytes: Uint8Array,
    payloadObj: unknown,
    channel?: TransportChannel | null,
  ) => Promise<void>;
  acquireWakeLock: () => Promise<void>;
  releaseWakeLock: () => Promise<void>;
  onChatItemAdd: (item: ChatItem) => void;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status" | "speedBytesPerSec">>,
  ) => void;
  onTransferBytes: (bytes: number) => void;
  onError: (err: AppError) => void;
}

export class FileSender {
  private activeSendFiles = new Map<string, ActiveSendFile>();
  private activeSendCount = 0;

  constructor(private readonly deps: FileSenderDeps) {}

  reset(): void {
    for (const entry of this.activeSendFiles.values()) {
      entry.paused = false;
      entry.credits.abort();
    }
    this.activeSendFiles.clear();
    this.activeSendCount = 0;
  }

  failAll(): void {
    for (const [fileId, entry] of this.activeSendFiles.entries()) {
      entry.paused = false;
      entry.credits.abort();
      this.deps.onFileItemUpdate(fileId, { status: "failed", speedBytesPerSec: undefined });
    }
    this.activeSendFiles.clear();
    this.activeSendCount = 0;
  }

  pauseAll(): void {
    for (const [fileId, entry] of this.activeSendFiles.entries()) {
      if (entry.pumping) {
        entry.paused = true;
        entry.credits.abort();
        this.deps.onFileItemUpdate(fileId, { speedBytesPerSec: undefined });
      }
    }
  }

  discard(fileId: string): void {
    const entry = this.activeSendFiles.get(fileId);
    if (entry) {
      entry.paused = false;
      entry.credits.abort();
      this.activeSendFiles.delete(fileId);
    }
  }

  grantCredits(fileId: string, creditBytes: number): void {
    this.activeSendFiles.get(fileId)?.credits.grant(creditBytes);
  }

  async offerFile(file: File): Promise<void> {
    if (file.size < 0 || file.size > appConfig.maxFileBytes) {
      throw new AppError("ERR_FRAME_TOO_LARGE", true);
    }
    const ch = this.deps.getChannel();
    if (!ch || !ch.isOpen()) {
      throw new AppError("ERR_CHANNEL_NOT_READY", true);
    }
    const preview = await extractMediaThumbnail(file);
    const fileIdBytes = new Uint8Array(16);
    crypto.getRandomValues(fileIdBytes);
    const fileIdHex = toHex(fileIdBytes);
    const chunkSize = ch.maxChunkBytes();
    const totalChunks = Math.ceil(file.size / chunkSize);

    this.activeSendFiles.set(fileIdHex, {
      file,
      fileIdBytes,
      fileIdHex,
      credits: new CreditWindow(appConfig.recvWindowBytes),
      pumping: false,
      paused: false,
    });

    const meta: FileMetaPayload = {
      fileId: fileIdHex,
      name: sanitizeFilename(file.name),
      size: file.size,
      totalChunks,
      chunkSize,
      ...(preview
        ? {
            thumbnail: preview.thumbnail,
            mediaKind: preview.mediaKind,
            duration: preview.duration,
          }
        : {}),
    };

    this.deps.onChatItemAdd({
      id: fileIdHex,
      sender: "self",
      kind: "file",
      fileId: fileIdHex,
      name: meta.name,
      size: file.size,
      progress: 0,
      status: "offered",
      thumbnail: meta.thumbnail,
      mediaKind: meta.mediaKind,
      duration: meta.duration,
      timestamp: Date.now(),
      read: false,
    });

    try {
      await this.deps.sendControlFrame(FrameType.FileMeta, fileIdBytes, meta);
    } catch (err) {
      this.activeSendFiles.delete(fileIdHex);
      this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      throw err;
    }
  }

  async pumpFileChunks(fileIdHex: string, startOffset = 0): Promise<void> {
    const entry = this.activeSendFiles.get(fileIdHex);
    const cipher = this.deps.getCipher();
    const pinnedCh = this.deps.getChannel();
    if (!entry || entry.pumping || !cipher || !pinnedCh || !pinnedCh.isOpen()) return;
    entry.paused = false;
    entry.pumping = true;

    this.activeSendCount += 1;
    if (this.activeSendCount === 1) {
      await this.deps.acquireWakeLock();
    }
    const chunkSize = pinnedCh.maxChunkBytes();
    const safeOffset = Math.min(Math.max(0, startOffset), entry.file.size);
    let offset = safeOffset;
    let seq = 0;
    let lastProgress = entry.file.size > 0 ? Math.round((offset / entry.file.size) * 100) : 0;
    const speedMeter = new TransferSpeedMeter(offset);
    const hasher = new StreamingSha256();
    let completed = false;

    this.deps.onFileItemUpdate(fileIdHex, {
      progress: lastProgress,
      status: "transferring",
      speedBytesPerSec: undefined,
    });

    try {
      if (safeOffset > 0) {
        let hashOffset = 0;
        const hashStep = transferConfig.hashChunkBytes;
        while (hashOffset < safeOffset) {
          if (entry.credits.isAborted) return;
          const hashEnd = Math.min(hashOffset + hashStep, safeOffset);
          let prefixBuf: Uint8Array;
          try {
            prefixBuf = new Uint8Array(await entry.file.slice(hashOffset, hashEnd).arrayBuffer());
          } catch (readErr) {
            throw new AppError("ERR_FILE_READ_FAILED", true, readErr);
          }
            hasher.update(prefixBuf);
            hashOffset = hashEnd;
        }
      }

      const readBatchSize = Math.max(chunkSize, transferConfig.fileReadBatchBytes);
      let batchStart = 0;
      let batchEnd = 0;
      let batchBuf: Uint8Array | null = null;

      while (offset < entry.file.size) {
        if (entry.credits.isAborted) return;
        if (!pinnedCh.isOpen()) throw new AppError("ERR_NETWORK_FAILED", true);

        const needed = Math.min(chunkSize, entry.file.size - offset);
        await entry.credits.waitFor(needed, transferConfig.creditWaitTimeoutMs);
        if (entry.credits.isAborted) return;
        if (!pinnedCh.isOpen()) throw new AppError("ERR_NETWORK_FAILED", true);

        const end = Math.min(offset + chunkSize, entry.file.size);
        if (!batchBuf || offset < batchStart || end > batchEnd) {
          batchStart = offset;
          batchEnd = Math.min(offset + readBatchSize, entry.file.size);
          try {
            batchBuf = new Uint8Array(await entry.file.slice(batchStart, batchEnd).arrayBuffer());
          } catch (readErr) {
            throw new AppError("ERR_FILE_READ_FAILED", true, readErr);
          }
        }
        const sliceBuf = batchBuf.subarray(offset - batchStart, end - batchStart);
        hasher.update(sliceBuf);
        const isLast = end >= entry.file.size ? 1 : 0;
        const encrypted = await cipher.encryptFrame(
          FrameType.FileChunk,
          isLast,
          seq,
          entry.fileIdBytes,
          sliceBuf,
        );
        await pinnedCh.sendFrame(encrypted);

        entry.credits.consume(sliceBuf.byteLength);
        offset = end;
        seq += 1;

        const progress = Math.round((offset / entry.file.size) * 100);
        const speed = speedMeter.sample(offset);
        if (progress !== lastProgress || speed.updated) {
          lastProgress = progress;
          this.deps.onFileItemUpdate(fileIdHex, {
            progress,
            status: "transferring",
            ...(speed.bytesPerSec ? { speedBytesPerSec: speed.bytesPerSec } : {}),
          });
        }
      }

      if (entry.credits.isAborted) return;
      const completePayload: FileCompletePayload = {
        fileId: fileIdHex,
        totalBytes: entry.file.size,
        sha256: hasher.digestHex(),
      };
      await this.deps.sendControlFrame(
        FrameType.FileComplete,
        entry.fileIdBytes,
        completePayload,
        pinnedCh,
      );
      completed = true;
      this.deps.onTransferBytes(entry.file.size);
      this.deps.onFileItemUpdate(fileIdHex, {
        progress: 100,
        status: "completed",
        speedBytesPerSec: undefined,
      });
    } catch (err) {
      if (!entry.credits.isAborted) {
        this.deps.onError(normalizeError(err));
        this.deps.onFileItemUpdate(fileIdHex, {
          status: "failed",
          speedBytesPerSec: undefined,
        });
      }
    } finally {
      if (completed || !entry.paused) {
        this.activeSendFiles.delete(fileIdHex);
      } else {
        entry.pumping = false;
        entry.paused = false;
        entry.credits = new CreditWindow(appConfig.recvWindowBytes);
      }
      this.activeSendCount = Math.max(0, this.activeSendCount - 1);
      if (this.activeSendCount === 0) {
        void this.deps.releaseWakeLock();
      }
    }
  }
}
