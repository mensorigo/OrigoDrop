import { transferConfig } from "@/config/transfer.config";
import { SessionCipher, ZERO_FILE_ID } from "@/crypto/cipher";
import { AppError } from "@/errors/appError";
import { FileReceiver, type SaveResultNotice } from "@/transfer/fileReceiver";
import { FileSender } from "@/transfer/fileSender";
import { decodeInlineImage } from "@/transfer/imageCodec";
import { normalizeFileId } from "@/transfer/receiveOfferCatalog";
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

export interface FileTransferEngineDeps {
  getChannel: () => TransportChannel | null;
  getCipher: () => SessionCipher | null;
  acquireWakeLock: () => Promise<void>;
  releaseWakeLock: () => Promise<void>;
  onChatItemAdd: (item: ChatItem) => void;
  onChatItemsAdd?: (items: ChatItem[]) => void;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status" | "speedBytesPerSec" | "previewUrl">>,
  ) => void;
  onMessagesRead: (ids: string[]) => void;
  onTransferBytes: (bytes: number) => void;
  onSaveResult?: (result: SaveResultNotice) => void;
  onError: (err: AppError) => void;
}

export class FileTransferEngine {
  private objectUrls: string[] = [];
  private inboundMessageCount = 0;
  private readonly sender: FileSender;
  private readonly receiver: FileReceiver;

  constructor(private readonly deps: FileTransferEngineDeps) {
    this.sender = new FileSender({
      getChannel: deps.getChannel,
      getCipher: deps.getCipher,
      sendControlFrame: (type, fileIdBytes, payloadObj, channel) =>
        this.sendControlFrame(type, fileIdBytes, payloadObj, channel),
      acquireWakeLock: deps.acquireWakeLock,
      releaseWakeLock: deps.releaseWakeLock,
      onChatItemAdd: deps.onChatItemAdd,
      onChatItemsAdd: deps.onChatItemsAdd,
      onFileItemUpdate: deps.onFileItemUpdate,
      onTransferBytes: deps.onTransferBytes,
      onError: deps.onError,
    });
    this.receiver = new FileReceiver({
      sendControlFrame: (type, fileIdBytes, payloadObj) =>
        this.sendControlFrame(type, fileIdBytes, payloadObj),
      onChatItemAdd: deps.onChatItemAdd,
      onFileItemUpdate: deps.onFileItemUpdate,
      onSaveResult: deps.onSaveResult,
    });
  }

  resetTransfers(): void {
    this.inboundMessageCount = 0;
    this.sender.reset();
    this.receiver.reset();
    void this.deps.releaseWakeLock();
  }

  failActiveTransfers(): void {
    this.sender.failAll();
    this.receiver.failAllActive();
    void this.deps.releaseWakeLock();
  }

  pauseActiveTransfers(): string[] {
    this.sender.pauseAll();
    const pausedRecvIds = this.receiver.pauseAllActive();
    void this.deps.releaseWakeLock();
    return pausedRecvIds;
  }

  getOfferedFiles(): FileMetaPayload[] {
    return this.receiver.getOfferedFiles();
  }

  restoreOfferedFiles(offers: FileMetaPayload[]): void {
    this.receiver.restoreOfferedFiles(offers);
  }

  setRoomId(roomId: string | null): void {
    this.sender.setRoomId(roomId);
  }

  async restorePendingSendFiles(roomId: string): Promise<Set<string>> {
    return this.sender.restorePendingFiles(roomId);
  }

  getActiveReceiveFileIds(): string[] {
    return this.receiver.getActiveFileIds();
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
    await this.sender.offerFile(file);
  }

  async sendFiles(files: File[]): Promise<void> {
    await this.sender.offerFiles(files);
  }

  async acceptOfferedFile(
    fileId: string,
    options?: { skipFilePicker?: boolean },
  ): Promise<void> {
    await this.receiver.acceptFile(fileId, options);
  }

  async acceptOfferedFiles(fileIds: string[]): Promise<void> {
    await this.receiver.acceptFiles(fileIds);
  }

  async previewOfferedFile(fileId: string): Promise<void> {
    await this.receiver.previewFile(fileId);
  }

  discardFile(fileId: string): void {
    const normalizedId = normalizeFileId(fileId) ?? fileId;
    this.receiver.discard(normalizedId);
    this.sender.discard(normalizedId);
  }

  async handlePayloadFrame(
    type: FrameType,
    seq: number,
    fileIdBytes: Uint8Array,
    plaintext: Uint8Array,
  ): Promise<void> {
    switch (type) {
      case FrameType.Text: {
        if (this.inboundMessageCount >= transferConfig.maxInboundMessages) {
          throw new AppError("ERR_QUOTA_EXCEEDED", true, "Inbound message limit exceeded");
        }
        this.inboundMessageCount += 1;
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
        if (this.inboundMessageCount >= transferConfig.maxInboundMessages) {
          throw new AppError("ERR_QUOTA_EXCEEDED", true, "Inbound message limit exceeded");
        }
        this.inboundMessageCount += 1;
        const decoded = await decodeInlineImage(plaintext);
        if (decoded.urls) {
          this.objectUrls.push(decoded.urls.previewUrl, decoded.urls.downloadUrl);
        }
        this.deps.onChatItemAdd(decoded.chatItem);
        break;
      }
      case FrameType.FileMeta: {
        if (this.inboundMessageCount >= transferConfig.maxInboundMessages) {
          throw new AppError("ERR_QUOTA_EXCEEDED", true, "Inbound message limit exceeded");
        }
        this.inboundMessageCount += 1;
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
        const normalizedId = normalizeFileId(accept.fileId);
        if (!normalizedId) break;
        const resumeOffset =
          typeof accept.resumeOffset === "number" &&
          Number.isFinite(accept.resumeOffset) &&
          accept.resumeOffset > 0
            ? Math.floor(accept.resumeOffset)
            : 0;
        void this.sender.pumpFileChunks(normalizedId, resumeOffset);
        break;
      }
      case FrameType.FileChunk:
        await this.receiver.handleChunk(seq, fileIdBytes, plaintext);
        break;
      case FrameType.CreditAck: {
        const obj = parseJsonRecord(plaintext);
        if (!obj || typeof obj.fileId !== "string" || typeof obj.creditBytes !== "number") break;
        const ack = obj as unknown as CreditAckPayload;
        const normalizedId = normalizeFileId(ack.fileId);
        if (!normalizedId) break;
        this.sender.grantCredits(normalizedId, ack.creditBytes);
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
}
