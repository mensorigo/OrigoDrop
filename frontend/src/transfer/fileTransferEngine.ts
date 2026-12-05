import { appConfig } from "@/config/app.config";
import { SessionCipher, ZERO_FILE_ID } from "@/crypto/cipher";
import { toHex } from "@/crypto/derive";
import { AppError, normalizeError } from "@/errors/appError";
import { sanitizeFilename } from "@/storage/sanitize";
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
const CREDIT_WAIT_TIMEOUT_MS = 15_000;

interface ActiveSendFile {
  file: File;
  fileIdBytes: Uint8Array;
  fileIdHex: string;
  creditBytes: number;
  creditWaiters: Array<() => void>;
  aborted: boolean;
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
      entry.aborted = true;
      for (const wake of entry.creditWaiters.splice(0)) wake();
    }
    this.activeSendFiles.clear();
    this.activeSendCount = 0;
    this.receiver.reset();
    void this.deps.releaseWakeLock();
  }

  failActiveTransfers(): void {
    for (const [fileId, entry] of this.activeSendFiles.entries()) {
      entry.aborted = true;
      for (const wake of entry.creditWaiters.splice(0)) wake();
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
      creditBytes: appConfig.recvWindowBytes,
      creditWaiters: [],
      aborted: false,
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
      sendEntry.aborted = true;
      for (const wake of sendEntry.creditWaiters.splice(0)) wake();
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
        const payload = JSON.parse(TEXT_DECODER.decode(plaintext)) as TextPayload;
        this.deps.onChatItemAdd({
          id: payload.id ?? crypto.randomUUID(),
          sender: "peer",
          kind: "text",
          text: payload.text,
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
        const meta = JSON.parse(TEXT_DECODER.decode(plaintext)) as FileMetaPayload;
        this.receiver.handleOfferMeta(meta);
        break;
      }
      case FrameType.FileAccept: {
        const accept = JSON.parse(TEXT_DECODER.decode(plaintext)) as FileAcceptPayload;
        void this.pumpFileChunks(accept.fileId, accept.resumeOffset);
        break;
      }
      case FrameType.FileChunk:
        await this.receiver.handleChunk(seq, fileIdBytes, plaintext);
        break;
      case FrameType.CreditAck: {
        const ack = JSON.parse(TEXT_DECODER.decode(plaintext)) as CreditAckPayload;
        const sendEntry = this.activeSendFiles.get(ack.fileId);
        if (sendEntry) {
          sendEntry.creditBytes += ack.creditBytes;
          for (const w of sendEntry.creditWaiters.splice(0)) w();
        }
        break;
      }
      case FrameType.FileComplete: {
        const comp = JSON.parse(TEXT_DECODER.decode(plaintext)) as FileCompletePayload;
        await this.receiver.handleComplete(comp);
        break;
      }
      case FrameType.ReadAck: {
        const ack = JSON.parse(TEXT_DECODER.decode(plaintext)) as ReadAckPayload;
        if (Array.isArray(ack.ids) && ack.ids.length > 0) {
          this.deps.onMessagesRead(ack.ids);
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

  private waitForCredit(entry: ActiveSendFile): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const onWake = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        const idx = entry.creditWaiters.indexOf(onWake);
        if (idx >= 0) entry.creditWaiters.splice(idx, 1);
        reject(new AppError("ERR_CONN_INTERRUPTED", true, "CreditAck timeout"));
      }, CREDIT_WAIT_TIMEOUT_MS);
      entry.creditWaiters.push(onWake);
    });
  }

  private async pumpFileChunks(fileIdHex: string, resumeOffset: number): Promise<void> {
    const entry = this.activeSendFiles.get(fileIdHex);
    const cipher = this.deps.getCipher();
    const pinnedCh = this.deps.getChannel();
    if (!entry || !cipher || !pinnedCh || !pinnedCh.isOpen()) return;

    this.activeSendCount += 1;
    if (this.activeSendCount === 1) {
      await this.deps.acquireWakeLock();
    }
    const chunkSize = pinnedCh.maxChunkBytes();
    let offset = resumeOffset;
    let seq = Math.floor(resumeOffset / chunkSize);
    let lastProgress = 0;

    this.deps.onFileItemUpdate(fileIdHex, { progress: 0, status: "transferring" });

    try {
      while (offset < entry.file.size) {
        if (entry.aborted) return;
        if (!pinnedCh.isOpen()) throw new AppError("ERR_NETWORK_FAILED", true);

        const needed = Math.min(chunkSize, entry.file.size - offset);
        while (entry.creditBytes < needed) {
          await this.waitForCredit(entry);
          if (entry.aborted) return;
          if (!pinnedCh.isOpen()) throw new AppError("ERR_NETWORK_FAILED", true);
        }

        const end = Math.min(offset + chunkSize, entry.file.size);
        let sliceBuf: Uint8Array;
        try {
          sliceBuf = new Uint8Array(await entry.file.slice(offset, end).arrayBuffer());
        } catch (readErr) {
          throw new AppError("ERR_FILE_READ_FAILED", true, readErr);
        }
        const isLast = end >= entry.file.size ? 1 : 0;
        const encrypted = await cipher.encryptFrame(
          FrameType.FileChunk,
          isLast,
          seq,
          entry.fileIdBytes,
          sliceBuf,
        );
        await pinnedCh.sendFrame(encrypted);

        entry.creditBytes -= sliceBuf.byteLength;
        offset = end;
        seq += 1;

        const progress = Math.round((offset / entry.file.size) * 100);
        if (progress !== lastProgress) {
          lastProgress = progress;
          this.deps.onFileItemUpdate(fileIdHex, { progress, status: "transferring" });
        }
      }

      if (entry.aborted) return;
      await this.sendControlFrame(
        FrameType.FileComplete,
        entry.fileIdBytes,
        {
          fileId: fileIdHex,
          totalBytes: entry.file.size,
          sha256: "",
        } satisfies FileCompletePayload,
        pinnedCh,
      );
      this.deps.onTransferBytes(entry.file.size);
      this.deps.onFileItemUpdate(fileIdHex, { progress: 100, status: "completed" });
    } catch (err) {
      if (!entry.aborted) {
        this.deps.onError(normalizeError(err));
        this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
      }
    } finally {
      this.activeSendFiles.delete(fileIdHex);
      this.activeSendCount = Math.max(0, this.activeSendCount - 1);
      if (this.activeSendCount === 0) {
        void this.deps.releaseWakeLock();
      }
    }
  }
}
