import { describe, expect, it, vi } from "vitest";
import { StreamingSha256 } from "@/crypto/sha256";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";
import type { FileSink } from "@/storage/sink.interface";
import { createReceiveSink } from "@/storage/sinkFactory";
import { FileReceiver, type SaveResultNotice } from "@/transfer/fileReceiver";
import { FrameType, type ChatItem, type FileChatItem, type FileMetaPayload } from "@/types/protocol";

class MemoryTestSink implements FileSink {
  readonly chunks: Uint8Array[] = [];
  closed = false;
  aborted = false;
  private readonly writer: OrderedChunkWriter;

  constructor() {
    this.writer = new OrderedChunkWriter((chunk) => {
      this.chunks.push(chunk);
    });
  }

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    await this.writer.push(seq, data);
  }

  bytesWritten(): number {
    return this.writer.bytesWritten();
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  async abort(): Promise<void> {
    this.aborted = true;
    this.writer.clear();
  }
}

let lastSink: MemoryTestSink | null = null;

vi.mock("@/storage/sinkFactory", () => ({
  createReceiveSink: vi.fn(async () => {
    lastSink = new MemoryTestSink();
    return { sink: lastSink, addedMemoryBytes: 0, savedLocation: "Downloads" };
  }),
  pickBatchDirectory: vi.fn(async () => null),
}));

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

describe("FileReceiver", () => {
  it("accepts offered file, reorders chunks, and completes with save notice", async () => {
    const added: ChatItem[] = [];
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
    const notices: SaveResultNotice[] = [];
    const sentControls: FrameType[] = [];

    const receiver = new FileReceiver({
      sendControlFrame: async (type) => {
        sentControls.push(type);
      },
      onChatItemAdd: (item) => added.push(item),
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
      onSaveResult: (res) => notices.push(res),
    });

    const fileId = "00112233445566778899aabbccddeeff";
    const meta: FileMetaPayload = {
      fileId,
      name: "demo.bin",
      size: 6,
      totalChunks: 2,
      chunkSize: 3,
    };
    receiver.handleOfferMeta(meta);
    expect(added).toHaveLength(1);

    await receiver.acceptFile(fileId);
    expect(sentControls).toContain(FrameType.FileAccept);

    const idBytes = hexToBytes(fileId);
    await receiver.handleChunk(1, idBytes, new Uint8Array([4, 5, 6]));
    await receiver.handleChunk(0, idBytes, new Uint8Array([1, 2, 3]));
    await receiver.handleComplete({ fileId, totalBytes: 6 });

    expect(lastSink?.closed).toBe(true);
    expect(lastSink?.bytesWritten()).toBe(6);
    expect(updates.some((u) => u.patch.status === "completed" && u.patch.progress === 100)).toBe(true);
    expect(notices).toEqual([
      expect.objectContaining({
        total: 1,
        succeeded: 1,
        failed: 0,
        location: "Downloads",
        isDirectory: false,
      }),
    ]);
  });

  it("marks transfer failed when FileComplete byte count mismatches", async () => {
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
    const notices: SaveResultNotice[] = [];

    const receiver = new FileReceiver({
      sendControlFrame: async () => {},
      onChatItemAdd: () => {},
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
      onSaveResult: (res) => notices.push(res),
    });

    const fileId = "ffeeddccbbaa99887766554433221100";
    receiver.handleOfferMeta({
      fileId,
      name: "short.bin",
      size: 10,
      totalChunks: 1,
      chunkSize: 10,
    });
    await receiver.acceptFile(fileId);
    await receiver.handleChunk(0, hexToBytes(fileId), new Uint8Array([1, 2, 3]));
    await receiver.handleComplete({ fileId, totalBytes: 10 });

    expect(lastSink?.aborted).toBe(true);
    expect(updates.some((u) => u.patch.status === "failed")).toBe(true);
    expect(notices).toEqual([
      expect.objectContaining({
        total: 1,
        succeeded: 0,
        failed: 1,
        location: "Downloads",
        isDirectory: false,
      }),
    ]);
  });

  it("aborts in-flight receives on failAllActive", async () => {
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
    const receiver = new FileReceiver({
      sendControlFrame: async () => {},
      onChatItemAdd: () => {},
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
    });

    const fileId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    receiver.handleOfferMeta({
      fileId,
      name: "aborted.bin",
      size: 100,
      totalChunks: 1,
      chunkSize: 100,
    });
    await receiver.acceptFile(fileId);
    receiver.failAllActive();

    expect(lastSink?.aborted).toBe(true);
    expect(updates.some((u) => u.patch.status === "failed")).toBe(true);
  });

  it("aborts and rejects when incoming chunks exceed declared meta.size", async () => {
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
    const receiver = new FileReceiver({
      sendControlFrame: async () => {},
      onChatItemAdd: () => {},
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
    });

    const fileId = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    receiver.handleOfferMeta({
      fileId,
      name: "tiny.bin",
      size: 4,
      totalChunks: 1,
      chunkSize: 4,
    });
    await receiver.acceptFile(fileId);
    await expect(
      receiver.handleChunk(0, hexToBytes(fileId), new Uint8Array([1, 2, 3, 4, 5])),
    ).rejects.toThrow("ERR_FRAME_TOO_LARGE");

    expect(lastSink?.aborted).toBe(true);
    expect(updates.some((u) => u.patch.status === "failed")).toBe(true);
  });

  it("rejects invalid or oversized file offer metadata", () => {
    const added: ChatItem[] = [];
    const receiver = new FileReceiver({
      sendControlFrame: async () => {},
      onChatItemAdd: (item) => added.push(item),
      onFileItemUpdate: () => {},
    });

    expect(() =>
      receiver.handleOfferMeta({
        fileId: "cccccccccccccccccccccccccccccccc",
        name: "bad.bin",
        size: -1,
        totalChunks: 1,
        chunkSize: 1024,
      }),
    ).toThrow("ERR_FRAME_TOO_LARGE");

    expect(() =>
      receiver.handleOfferMeta({
        fileId: "dddddddddddddddddddddddddddddddd",
        name: "huge.bin",
        size: Number.MAX_SAFE_INTEGER,
        totalChunks: 1,
        chunkSize: 1024,
      }),
    ).toThrow("ERR_FRAME_TOO_LARGE");

    expect(added).toHaveLength(0);
  });

  it("aborts stalled receive after 20s inactivity and resets timer on incoming chunks", async () => {
    vi.useFakeTimers();
    try {
      const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
      const notices: SaveResultNotice[] = [];
      const receiver = new FileReceiver({
        sendControlFrame: async () => {},
        onChatItemAdd: () => {},
        onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
        onSaveResult: (res) => notices.push(res),
      });

      const fileId = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
      receiver.handleOfferMeta({
        fileId,
        name: "stalled.bin",
        size: 10,
        totalChunks: 2,
        chunkSize: 5,
      });
      await receiver.acceptFile(fileId);

      await vi.advanceTimersByTimeAsync(15_000);
      await receiver.handleChunk(0, hexToBytes(fileId), new Uint8Array([1, 2, 3, 4, 5]));
      expect(lastSink?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(19_999);
      expect(lastSink?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(lastSink?.aborted).toBe(true);
      expect(updates.some((u) => u.patch.status === "failed")).toBe(true);
      expect(notices).toEqual([
        expect.objectContaining({
          total: 1,
          succeeded: 0,
          failed: 1,
        }),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects truncated FileComplete when peer reports fewer bytes than meta.size", async () => {
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
    const receiver = new FileReceiver({
      sendControlFrame: async () => {},
      onChatItemAdd: () => {},
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
    });

    const fileId = "12121212121212121212121212121212";
    receiver.handleOfferMeta({
      fileId,
      name: "full.bin",
      size: 10,
      totalChunks: 2,
      chunkSize: 5,
    });
    await receiver.acceptFile(fileId);
    await receiver.handleChunk(0, hexToBytes(fileId), new Uint8Array([1, 2, 3, 4, 5]));
    await receiver.handleComplete({ fileId, totalBytes: 5 });

    expect(lastSink?.aborted).toBe(true);
    expect(lastSink?.closed).toBe(false);
    expect(updates.some((u) => u.patch.status === "failed")).toBe(true);
  });

  it("aborts and fails when FileComplete SHA-256 digest does not match received bytes", async () => {
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
    const receiver = new FileReceiver({
      sendControlFrame: async () => {},
      onChatItemAdd: () => {},
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
    });

    const fileId = "34343434343434343434343434343434";
    receiver.handleOfferMeta({
      fileId,
      name: "hashcheck.bin",
      size: 6,
      totalChunks: 2,
      chunkSize: 3,
    });
    await receiver.acceptFile(fileId);
    await receiver.handleChunk(1, hexToBytes(fileId), new Uint8Array([4, 5, 6]));
    await receiver.handleChunk(0, hexToBytes(fileId), new Uint8Array([1, 2, 3]));
    await receiver.handleComplete({
      fileId,
      totalBytes: 6,
      sha256: "0000000000000000000000000000000000000000000000000000000000000000",
    });

    expect(lastSink?.aborted).toBe(true);
    expect(lastSink?.closed).toBe(false);
    expect(updates.some((u) => u.patch.status === "failed")).toBe(true);
  });

  it("resumes from sink initialBytes and verifies full-file SHA-256 via computeSha256", async () => {
    const fullData = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const hasher = new StreamingSha256();
    hasher.update(fullData);
    const fullSha = hasher.digestHex();
    let closed = false;
    let writtenTail = 0;
    const resumableSink: FileSink = {
      initialBytes: 3,
      async writeChunk(_seq, data) {
        writtenTail += data.byteLength;
      },
      bytesWritten() {
        return 3 + writtenTail;
      },
      async computeSha256() {
        return fullSha;
      },
      async close() {
        closed = true;
      },
      async abort() {},
    };
    vi.mocked(createReceiveSink).mockResolvedValueOnce({
      sink: resumableSink,
      addedMemoryBytes: 0,
    });

    const sentPayloads: Array<{ type: FrameType; payload: unknown }> = [];
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
    const receiver = new FileReceiver({
      sendControlFrame: async (type, _id, payload) => {
        sentPayloads.push({ type, payload });
      },
      onChatItemAdd: () => {},
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
    });

    const fileId = "56565656565656565656565656565656";
    receiver.handleOfferMeta({
      fileId,
      name: "resumed.bin",
      size: 6,
      totalChunks: 2,
      chunkSize: 3,
    });
    await receiver.acceptFile(fileId, { skipFilePicker: true });

    expect(sentPayloads).toContainEqual({
      type: FrameType.FileAccept,
      payload: { fileId, resumeOffset: 3 },
    });

    await receiver.handleChunk(0, hexToBytes(fileId), new Uint8Array([4, 5, 6]));
    await receiver.handleComplete({ fileId, totalBytes: 6, sha256: fullSha });

    expect(closed).toBe(true);
    expect(updates.some((u) => u.patch.status === "completed" && u.patch.progress === 100)).toBe(true);
  });
});
