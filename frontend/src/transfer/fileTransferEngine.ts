import { appConfig } from "@/config/app.config";
import { SessionCipher, ZERO_FILE_ID } from "@/crypto/cipher";
import { toHex } from "@/crypto/derive";
import { AppError, normalizeError } from "@/errors/appError";
import { isAllowedRasterMime, sanitizeFilename } from "@/storage/sanitize";
import type { FileSink } from "@/storage/sink.interface";
import { createReceiveSink } from "@/storage/sinkFactory";
import { decodeInlineImage, encodeInlineImage } from "@/transfer/imageCodec";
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

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

interface ActiveSendFile {
  file: File;
  fileIdBytes: Uint8Array;
  fileIdHex: string;
  creditBytes: number;
  creditWaiters: Array<() => void>;
}

interface ActiveRecvFile {
  meta: FileMetaPayload;
  sink: FileSink;
  lastAckedBytes: number;
}

export interface FileTransferEngineDeps {
  getChannel: () => TransportChannel | null;
  getCipher: () => SessionCipher | null;
  isP2PActive: () => boolean;
  acquireWakeLock: () => Promise<void>;
  releaseWakeLock: () => Promise<void>;
  onChatItemAdd: (item: ChatItem) => void;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status">>,
  ) => void;
  onMessagesRead: (ids: string[]) => void;
  onTransferBytes: (bytes: number) => void;
  onError: (err: AppError) => void;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export class FileTransferEngine {
  private offeredFiles = new Map<string, FileMetaPayload>();
  private activeSendFiles = new Map<string, ActiveSendFile>();
  private activeRecvFiles = new Map<string, ActiveRecvFile>();
  private sessionMemUsed = 0;
  private objectUrls: string[] = [];

  constructor(private readonly deps: FileTransferEngineDeps) {}

  resetTransfers(): void {
    this.offeredFiles.clear();
    this.activeSendFiles.clear();
    for (const r of this.activeRecvFiles.values()) {
      void r.sink.abort();
    }
    this.activeRecvFiles.clear();
    this.sessionMemUsed = 0;
    void this.deps.releaseWakeLock();
  }

  revokeMediaUrls(): void {
    for (const u of this.objectUrls) {
      URL.revokeObjectURL(u);
    }
    this.objectUrls = [];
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
    if (!ch) {
      throw new AppError("ERR_NETWORK_FAILED", true);
    }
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
    });

    const meta: FileMetaPayload = {
      fileId: fileIdHex,
      name: sanitizeFilename(file.name),
      size: file.size,
      totalChunks,
      chunkSize,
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
      timestamp: Date.now(),
      read: false,
    });

    await this.sendControlFrame(FrameType.FileMeta, fileIdBytes, meta);
  }

  async sendImageFile(file: File): Promise<void> {
    const cipher = this.deps.getCipher();
    const ch = this.deps.getChannel();
    if (!cipher || !ch) {
      throw new AppError("ERR_NETWORK_FAILED", true);
    }
    const maxInlineBytes = this.deps.isP2PActive() ? 10 * 1024 * 1024 : 1_400_000;
    if (!isAllowedRasterMime(file.type) || file.size > maxInlineBytes) {
      await this.sendFile(file);
      return;
    }

    const encoded = await encodeInlineImage(file);
    if (!encoded) {
      await this.sendFile(file);
      return;
    }

    this.objectUrls.push(encoded.urls.previewUrl, encoded.urls.downloadUrl);
    const encrypted = await cipher.encryptFrame(FrameType.Image, 0, 0, ZERO_FILE_ID, encoded.body);
    await ch.sendFrame(encrypted);
    this.deps.onTransferBytes(encoded.byteLength);
    this.deps.onChatItemAdd(encoded.chatItem);
  }

  async acceptOfferedFile(fileId: string): Promise<void> {
    const meta = this.offeredFiles.get(fileId);
    if (!meta) return;
    await this.openSinkAndStart(meta, false);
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
        meta.name = sanitizeFilename(meta.name);
        this.offeredFiles.set(meta.fileId, meta);
        this.deps.onChatItemAdd({
          id: meta.fileId,
          sender: "peer",
          kind: "file",
          fileId: meta.fileId,
          name: meta.name,
          size: meta.size,
          progress: 0,
          status: "offered",
          timestamp: Date.now(),
          read: false,
        });
        if (meta.size <= appConfig.autoReceiveMaxBytes) {
          await this.openSinkAndStart(meta, true);
        }
        break;
      }
      case FrameType.FileAccept: {
        const accept = JSON.parse(TEXT_DECODER.decode(plaintext)) as FileAcceptPayload;
        void this.pumpFileChunks(accept.fileId, accept.resumeOffset);
        break;
      }
      case FrameType.FileChunk:
        await this.handleIncomingChunk(seq, fileIdBytes, plaintext);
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
      case FrameType.FileComplete:
        await this.handleIncomingComplete(plaintext);
        break;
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
  ): Promise<void> {
    const cipher = this.deps.getCipher();
    const ch = this.deps.getChannel();
    if (!cipher || !ch) {
      throw new AppError("ERR_NETWORK_FAILED", true);
    }
    const raw = TEXT_ENCODER.encode(JSON.stringify(payloadObj));
    const frame = await cipher.encryptFrame(type, 0, 0, fileIdBytes, raw);
    await ch.sendFrame(frame);
  }

  private async pumpFileChunks(fileIdHex: string, resumeOffset: number): Promise<void> {
    const entry = this.activeSendFiles.get(fileIdHex);
    const cipher = this.deps.getCipher();
    const initialCh = this.deps.getChannel();
    if (!entry || !cipher || !initialCh) return;

    await this.deps.acquireWakeLock();
    const chunkSize = initialCh.maxChunkBytes();
    let offset = resumeOffset;
    let seq = Math.floor(resumeOffset / chunkSize);

    try {
      while (offset < entry.file.size) {
        const active = this.deps.getChannel();
        if (!active) throw new AppError("ERR_NETWORK_FAILED", true);

        while (entry.creditBytes < chunkSize) {
          await new Promise<void>((resolve) => entry.creditWaiters.push(resolve));
        }

        const end = Math.min(offset + chunkSize, entry.file.size);
        const sliceBuf = new Uint8Array(await entry.file.slice(offset, end).arrayBuffer());
        const isLast = end >= entry.file.size ? 1 : 0;
        const encrypted = await cipher.encryptFrame(
          FrameType.FileChunk,
          isLast,
          seq,
          entry.fileIdBytes,
          sliceBuf,
        );
        await active.sendFrame(encrypted);

        entry.creditBytes -= sliceBuf.byteLength;
        offset = end;
        seq += 1;

        const progress = Math.round((offset / entry.file.size) * 100);
        this.deps.onFileItemUpdate(fileIdHex, { progress, status: "transferring" });
      }

      await this.sendControlFrame(FrameType.FileComplete, entry.fileIdBytes, {
        fileId: fileIdHex,
        totalBytes: entry.file.size,
        sha256: "",
      } satisfies FileCompletePayload);
      this.deps.onTransferBytes(entry.file.size);
      this.deps.onFileItemUpdate(fileIdHex, { progress: 100, status: "completed" });
    } catch (err) {
      this.deps.onError(normalizeError(err));
      this.deps.onFileItemUpdate(fileIdHex, { status: "failed" });
    } finally {
      this.activeSendFiles.delete(fileIdHex);
      void this.deps.releaseWakeLock();
    }
  }

  private async openSinkAndStart(meta: FileMetaPayload, isAutoSmall: boolean): Promise<void> {
    const fileIdBytes = hexToBytes(meta.fileId);
    const { sink, addedMemoryBytes } = await createReceiveSink(
      meta,
      isAutoSmall,
      this.sessionMemUsed,
    );
    this.sessionMemUsed += addedMemoryBytes;
    this.activeRecvFiles.set(meta.fileId, { meta, sink, lastAckedBytes: 0 });
    this.deps.onFileItemUpdate(meta.fileId, { status: "transferring" });
    await this.sendControlFrame(FrameType.FileAccept, fileIdBytes, {
      fileId: meta.fileId,
      resumeOffset: 0,
    } satisfies FileAcceptPayload);
  }

  private async handleIncomingChunk(
    seq: number,
    fileIdBytes: Uint8Array,
    plaintext: Uint8Array,
  ): Promise<void> {
    const fileIdHex = toHex(fileIdBytes);
    const recv = this.activeRecvFiles.get(fileIdHex);
    if (!recv) return;

    await recv.sink.writeChunk(seq, plaintext);
    const written = recv.sink.bytesWritten();
    const progress = recv.meta.size > 0 ? Math.round((written / recv.meta.size) * 100) : 100;
    this.deps.onFileItemUpdate(fileIdHex, { progress });

    if (written - recv.lastAckedBytes >= appConfig.creditStepBytes) {
      const delta = written - recv.lastAckedBytes;
      recv.lastAckedBytes = written;
      await this.sendControlFrame(FrameType.CreditAck, fileIdBytes, {
        fileId: fileIdHex,
        ackOffset: written,
        creditBytes: delta,
      } satisfies CreditAckPayload);
    }
  }

  private async handleIncomingComplete(plaintext: Uint8Array): Promise<void> {
    const comp = JSON.parse(TEXT_DECODER.decode(plaintext)) as FileCompletePayload;
    const recv = this.activeRecvFiles.get(comp.fileId);
    if (!recv) return;

    if (recv.sink.bytesWritten() !== comp.totalBytes) {
      await recv.sink.abort();
      this.deps.onFileItemUpdate(comp.fileId, { status: "failed" });
    } else {
      await recv.sink.close();
      this.deps.onFileItemUpdate(comp.fileId, { progress: 100, status: "completed" });
    }
    this.activeRecvFiles.delete(comp.fileId);
    this.offeredFiles.delete(comp.fileId);
  }
}
