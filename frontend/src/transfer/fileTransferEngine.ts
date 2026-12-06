import { appConfig } from "@/config/app.config";
import { transferConfig } from "@/config/transfer.config";
import { SessionCipher, ZERO_FILE_ID } from "@/crypto/cipher";
import { toHex } from "@/crypto/derive";
import { StreamingSha256 } from "@/crypto/sha256";
import { AppError, normalizeError } from "@/errors/appError";
import { sanitizeFilename } from "@/storage/sanitize";
import { CreditWindow } from "@/transfer/creditWindow";
import { FileReceiver, type SaveResultNotice } from "@/transfer/fileReceiver";
import { decodeInlineImage } from "@/transfer/imageCodec";
import { extractMediaThumbnail } from "@/transfer/mediaThumbnail";
import type { TransportChannel } from "@/transport/channel.interface";
import {
  FrameType,
  type ChatItem,
  type CreditAckPayload,
  type FileAcceptPayload,
  type FileChatItem,
  type FileCompletePayload,
  type FileMetaPayload,
  type ReadAckPayload,
  type TextPayload,
} from "@/types/protocol";

export type { SaveResultNotice } from "@/transfer/fileReceiver";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

function parseJsonRecord(plaintext: Uint8Array): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(TEXT_DECODER.decode(plaintext));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

interface ActiveSendFile {
  file: File;
  fileIdBytes: Uint8Array;
  fileIdHex: string;
  credits: CreditWindow;
  pumping: boolean;
}

export interface FileTransferEngineDeps {
  getChannel: () => TransportChannel | null;
  getCipher: () => SessionCipher | null;
  acquireWakeLock: () => Promise<void>;
  releaseWakeLock: () => Promise<void>;
  onChatItemAdd: (item: ChatItem) => void;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status">>,
  ) => void;
  onMessagesRead: (ids: string[]) => void;
  onTransferBytes: (bytes: number) => void;
  onSaveResult?: (result: SaveResultNotice) => void;
  onError: (err: AppError) => void;
}

export class FileTransferEngine {
  private activeSendFiles = new Map<string, ActiveSendFile>();
  private activeSendCount = 0;
  private objectUrls: string[] = [];
  private readonly receiver: FileReceiver;

  constructor(private readonly deps: FileTransferEngineDeps) {
    this.receiver = new FileReceiver({
      sendControlFrame: (type, fileIdBytes, payloadObj) =>
        this.sendControlFrame(type, fileIdBytes, payloadObj),
      onChatItemAdd: deps.onChatItemAdd,
      onFileItemUpdate: deps.onFileItemUpdate,
      onSaveResult: deps.onSaveResult,
    });
  }

  resetTransfers(): void {
    for (const entry of this.activeSendFiles.values()) {
      entry.credits.abort();
    }
    this.activeSendFiles.clear();
    this.activeSendCount = 0;
    this.receiver.reset();
    void this.deps.releaseWakeLock();
  }

  failActiveTransfers(): void {
    for (const [fileId, entry] of this.activeSendFiles.entries()) {
      entry.credits.abort();
      this.deps.onFileItemUpdate(fileId, { status: "failed" });
    }
    this.activeSendFiles.clear();
    this.activeSendCount = 0;
    this.receiver.failAllActive();
    void this.deps.releaseWakeLock();
  }

  revokeMediaUrls(): void {
    for (const u of this.objectUrls) {
      URL.revokeObjectURL(u);
    }
    this.objectUrls = [];
  }

  getActiveMemoryBytes(): number {
    return this.receiver.getActiveMemoryBytes();
  }

  async sendText(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed.length > transferConfig.maxTextChars) {
      throw new AppError("ERR_FRAME_TOO_LARGE", true);
    }
    const id = crypto.randomUUID();
    await this.sendControlFrame(FrameType.Text, ZERO_FILE_ID, {
      id,
      text: trimmed,
    } satisfies TextPayload);
    this.deps.onTransferBytes(TEXT_ENCODER.encode(trimmed).byteLength);
    this.deps.onChatItemAdd({
      id,
      sender: "self",
      kind: "text",
      text: trimmed,
      timestamp: Date.now(),
      read: false,
    });
  }

  async sendReadAck(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      await this.sendControlFrame(FrameType.ReadAck, ZERO_FILE_ID, {
        ids,
      } satisfies ReadAckPayload);
    } catch {
      return;
    }
  }

  async sendFile(file: File): Promise<void> {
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
      await this.sendControlFrame(FrameType.FileMeta, fileIdBytes, meta);
    } catch (err) {
      this.activeSendFiles.delete(fileIdHex);
      this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      throw err;
    }
  }

  async acceptOfferedFile(fileId: string): Promise<void> {
    await this.receiver.acceptFile(fileId);
  }

  async acceptOfferedFiles(fileIds: string[]): Promise<void> {
    await this.receiver.acceptFiles(fileIds);
  }

  discardFile(fileId: string): void {
    this.receiver.discard(fileId);
    const sendEntry = this.activeSendFiles.get(fileId);
    if (sendEntry) {
      sendEntry.credits.abort();
      this.activeSendFiles.delete(fileId);
    }
  }

  async handlePayloadFrame(
    type: FrameType,
    seq: number,
    fileIdBytes: Uint8Array,
    plaintext: Uint8Array,
  ): Promise<void> {
    switch (type) {
      case FrameType.Text: {
        const obj = parseJsonRecord(plaintext);
        if (!obj || typeof obj.text !== "string") break;
        const payload = obj as unknown as TextPayload;
        const safeText =
          payload.text.length > transferConfig.maxTextChars
            ? payload.text.slice(0, transferConfig.maxTextChars)
            : payload.text;
        this.deps.onChatItemAdd({
          id: typeof payload.id === "string" && payload.id ? payload.id : crypto.randomUUID(),
          sender: "peer",
          kind: "text",
          text: safeText,
          timestamp: Date.now(),
          read: false,
        });
        break;
      }
      case FrameType.Image: {
        const decoded = await decodeInlineImage(plaintext);
        if (decoded.urls) {
          this.objectUrls.push(decoded.urls.previewUrl, decoded.urls.downloadUrl);
        }
        this.deps.onChatItemAdd(decoded.chatItem);
        break;
      }
      case FrameType.FileMeta: {
        const obj = parseJsonRecord(plaintext);
        if (
          !obj ||
          typeof obj.fileId !== "string" ||
          typeof obj.name !== "string" ||
          typeof obj.size !== "number"
        ) {
          break;
        }
        this.receiver.handleOfferMeta(obj as unknown as FileMetaPayload);
        break;
      }
      case FrameType.FileAccept: {
        const obj = parseJsonRecord(plaintext);
        if (!obj || typeof obj.fileId !== "string") break;
        const accept = obj as unknown as FileAcceptPayload;
        const resumeOffset =
          typeof accept.resumeOffset === "number" &&
          Number.isFinite(accept.resumeOffset) &&
          accept.resumeOffset > 0
            ? Math.floor(accept.resumeOffset)
            : 0;
        void this.pumpFileChunks(accept.fileId, resumeOffset);
        break;
      }
      case FrameType.FileChunk:
        await this.receiver.handleChunk(seq, fileIdBytes, plaintext);
        break;
      case FrameType.CreditAck: {
        const obj = parseJsonRecord(plaintext);
        if (!obj || typeof obj.fileId !== "string" || typeof obj.creditBytes !== "number") break;
        const ack = obj as unknown as CreditAckPayload;
        const sendEntry = this.activeSendFiles.get(ack.fileId);
        sendEntry?.credits.grant(ack.creditBytes);
        break;
      }
      case FrameType.FileComplete: {
        const obj = parseJsonRecord(plaintext);
        if (!obj || typeof obj.fileId !== "string" || typeof obj.totalBytes !== "number") break;
        await this.receiver.handleComplete(obj as unknown as FileCompletePayload);
        break;
      }
      case FrameType.ReadAck: {
        const obj = parseJsonRecord(plaintext);
        if (!obj || !Array.isArray(obj.ids)) break;
        const ack = obj as unknown as ReadAckPayload;
        const validIds = ack.ids.filter((id): id is string => typeof id === "string");
        if (validIds.length > 0) {
          this.deps.onMessagesRead(validIds);
        }
        break;
      }
    }
  }

  private async sendControlFrame(
    type: FrameType,
    fileIdBytes: Uint8Array,
    payloadObj: unknown,
    channel?: TransportChannel | null,
  ): Promise<void> {
    const cipher = this.deps.getCipher();
    const ch = channel ?? this.deps.getChannel();
    if (!cipher || !ch || !ch.isOpen()) {
      throw new AppError("ERR_CHANNEL_NOT_READY", true);
    }
    const raw = TEXT_ENCODER.encode(JSON.stringify(payloadObj));
    const frame = await cipher.encryptFrame(type, 0, 0, fileIdBytes, raw);
    await ch.sendFrame(frame);
  }

  private async pumpFileChunks(fileIdHex: string, startOffset = 0): Promise<void> {
    const entry = this.activeSendFiles.get(fileIdHex);
    const cipher = this.deps.getCipher();
    const pinnedCh = this.deps.getChannel();
    if (!entry || entry.pumping || !cipher || !pinnedCh || !pinnedCh.isOpen()) return;
    entry.pumping = true;

    this.activeSendCount += 1;
    if (this.activeSendCount === 1) {
      await this.deps.acquireWakeLock();
    }
    const chunkSize = pinnedCh.maxChunkBytes();
    const safeOffset = Math.min(Math.max(0, startOffset), entry.file.size);
    let offset = safeOffset;
    let seq = Math.floor(safeOffset / chunkSize);
    let lastProgress = entry.file.size > 0 ? Math.round((offset / entry.file.size) * 100) : 0;
    const hasher = safeOffset === 0 ? new StreamingSha256() : null;
    let completed = false;

    this.deps.onFileItemUpdate(fileIdHex, { progress: lastProgress, status: "transferring" });

    try {
      while (offset < entry.file.size) {
        if (entry.credits.isAborted) return;
        if (!pinnedCh.isOpen()) throw new AppError("ERR_NETWORK_FAILED", true);

        const needed = Math.min(chunkSize, entry.file.size - offset);
        await entry.credits.waitFor(needed, transferConfig.creditWaitTimeoutMs);
        if (entry.credits.isAborted) return;
        if (!pinnedCh.isOpen()) throw new AppError("ERR_NETWORK_FAILED", true);

        const end = Math.min(offset + chunkSize, entry.file.size);
        let sliceBuf: Uint8Array;
        try {
          sliceBuf = new Uint8Array(await entry.file.slice(offset, end).arrayBuffer());
        } catch (readErr) {
          throw new AppError("ERR_FILE_READ_FAILED", true, readErr);
        }
        hasher?.update(sliceBuf);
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
        if (progress !== lastProgress) {
          lastProgress = progress;
          this.deps.onFileItemUpdate(fileIdHex, { progress, status: "transferring" });
        }
      }

      if (entry.credits.isAborted) return;
      const completePayload: FileCompletePayload = {
        fileId: fileIdHex,
        totalBytes: entry.file.size,
        ...(hasher ? { sha256: hasher.digestHex() } : {}),
      };
      await this.sendControlFrame(
        FrameType.FileComplete,
        entry.fileIdBytes,
        completePayload,
        pinnedCh,
      );
      completed = true;
      this.deps.onTransferBytes(entry.file.size);
      this.deps.onFileItemUpdate(fileIdHex, { progress: 100, status: "completed" });
    } catch (err) {
      if (!entry.credits.isAborted) {
        this.deps.onError(normalizeError(err));
        this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      }
    } finally {
      if (completed || entry.credits.isAborted) {
        this.activeSendFiles.delete(fileIdHex);
      } else {
        entry.pumping = false;
        entry.credits = new CreditWindow(appConfig.recvWindowBytes);
      }
      this.activeSendCount = Math.max(0, this.activeSendCount - 1);
      if (this.activeSendCount === 0) {
        void this.deps.releaseWakeLock();
      }
    }
  }
}
