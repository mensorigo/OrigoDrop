import { appConfig } from "@/config/app.config";
import { transferConfig } from "@/config/transfer.config";
import { SessionCipher } from "@/crypto/cipher";
import { toHex } from "@/crypto/derive";
import { StreamingSha256 } from "@/crypto/sha256";
import { AppError, normalizeError } from "@/errors/appError";
import { isRasterImageFile, isVideoFile } from "@/lib/media";
import {
  deletePendingSendFile,
  loadPendingSendFiles,
  savePendingSendFile,
} from "@/storage/pendingSendStore";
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
  onChatItemsAdd?: (items: ChatItem[]) => void;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status" | "speedBytesPerSec" | "previewUrl">>,
  ) => void;
  onTransferBytes: (bytes: number) => void;
  onError: (err: AppError) => void;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{32}$/i.test(hex)) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export class FileSender {
  private activeSendFiles = new Map<string, ActiveSendFile>();
  private previewUrls = new Map<string, string>();
  private activeSendCount = 0;
  private currentRoomId: string | null = null;

  constructor(private readonly deps: FileSenderDeps) {}

  setRoomId(roomId: string | null): void {
    this.currentRoomId = roomId;
  }

  async restorePendingFiles(roomId: string): Promise<Set<string>> {
    this.currentRoomId = roomId;
    const restored = await loadPendingSendFiles(roomId);
    const restoredIds = new Set<string>();
    for (const [fileIdHex, file] of restored.entries()) {
      const fileIdBytes = hexToBytes(fileIdHex);
      if (!fileIdBytes) continue;
      this.activeSendFiles.set(fileIdHex, {
        file,
        fileIdBytes,
        fileIdHex,
        credits: new CreditWindow(appConfig.recvWindowBytes),
        pumping: false,
        paused: false,
      });
      restoredIds.add(fileIdHex);
      if (isRasterImageFile(file) || isVideoFile(file)) {
        const existingUrl = this.previewUrls.get(fileIdHex);
        if (existingUrl) {
          URL.revokeObjectURL(existingUrl);
        }
        const previewUrl = URL.createObjectURL(file);
        this.previewUrls.set(fileIdHex, previewUrl);
        this.deps.onFileItemUpdate(fileIdHex, { previewUrl });
      }
    }
    return restoredIds;
  }

  reset(): void {
    for (const entry of this.activeSendFiles.values()) {
      entry.paused = false;
      entry.credits.abort();
    }
    this.activeSendFiles.clear();
    for (const url of this.previewUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.previewUrls.clear();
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
    const previewUrl = this.previewUrls.get(fileId);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      this.previewUrls.delete(fileId);
    }
    void deletePendingSendFile(fileId);
  }

  grantCredits(fileId: string, creditBytes: number): void {
    this.activeSendFiles.get(fileId)?.credits.grant(creditBytes);
  }

  async offerFile(file: File): Promise<void> {
    await this.offerFiles([file]);
  }

  async offerFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    for (const file of files) {
      if (file.size < 0 || file.size > appConfig.maxFileBytes) {
        throw new AppError("ERR_FRAME_TOO_LARGE", true);
      }
    }
    const ch = this.deps.getChannel();
    if (!ch || !ch.isOpen()) {
      throw new AppError("ERR_CHANNEL_NOT_READY", true);
    }
    const chunkSize = ch.maxChunkBytes();
    const baseTimestamp = Date.now();

    const prepared = await Promise.all(
      files.map(async (file, index) => {
        const preview = await extractMediaThumbnail(file);
        const mediaKind =
          preview?.mediaKind ??
          (isRasterImageFile(file) ? "image" : isVideoFile(file) ? "video" : undefined);
        const fileIdBytes = new Uint8Array(16);
        crypto.getRandomValues(fileIdBytes);
        const fileIdHex = toHex(fileIdBytes);
        const totalChunks = Math.ceil(file.size / chunkSize);
        const previewUrl = mediaKind ? URL.createObjectURL(file) : undefined;
        const meta: FileMetaPayload = {
          fileId: fileIdHex,
          name: sanitizeFilename(file.name),
          size: file.size,
          totalChunks,
          chunkSize,
          ...(mediaKind ? { mediaKind } : {}),
          ...(preview
            ? {
                thumbnail: preview.thumbnail,
                duration: preview.duration,
              }
            : {}),
        };
        const chatItem: FileChatItem = {
          id: fileIdHex,
          sender: "self",
          kind: "file",
          fileId: fileIdHex,
          name: meta.name,
          size: file.size,
          progress: 0,
          status: "offered",
          thumbnail: meta.thumbnail,
          previewUrl,
          mediaKind: meta.mediaKind,
          duration: meta.duration,
          timestamp: baseTimestamp + index,
          read: false,
        };
        return { file, fileIdBytes, fileIdHex, previewUrl, meta, chatItem };
      }),
    );

    for (const entry of prepared) {
      if (entry.previewUrl) {
        this.previewUrls.set(entry.fileIdHex, entry.previewUrl);
      }
      this.activeSendFiles.set(entry.fileIdHex, {
        file: entry.file,
        fileIdBytes: entry.fileIdBytes,
        fileIdHex: entry.fileIdHex,
        credits: new CreditWindow(appConfig.recvWindowBytes),
        pumping: false,
        paused: false,
      });
    }

    if (prepared.length > 1 && this.deps.onChatItemsAdd) {
      this.deps.onChatItemsAdd(prepared.map((entry) => entry.chatItem));
    } else {
      for (const entry of prepared) {
        this.deps.onChatItemAdd(entry.chatItem);
      }
    }

    for (const entry of prepared) {
      try {
        await this.deps.sendControlFrame(FrameType.FileMeta, entry.fileIdBytes, entry.meta);
        if (appConfig.reconnectEnabled && this.currentRoomId) {
          void savePendingSendFile(this.currentRoomId, entry.fileIdHex, entry.file);
        }
      } catch (err) {
        this.activeSendFiles.delete(entry.fileIdHex);
        this.deps.onFileItemUpdate(entry.fileIdHex, { status: "failed" });
        throw err;
      }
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
        void deletePendingSendFile(fileIdHex);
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
