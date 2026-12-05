import { describe, expect, it } from "vitest";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";

describe("OrderedChunkWriter", () => {
  it("buffers out-of-order chunks and flushes strictly in sequence", async () => {
    const written: number[] = [];
    const writer = new OrderedChunkWriter(async (chunk) => {
      written.push(...chunk);
    });

    await writer.push(2, new Uint8Array([5, 6]));
    await writer.push(1, new Uint8Array([3, 4]));
    expect(written).toEqual([]);
    expect(writer.bytesWritten()).toBe(0);

    await writer.push(0, new Uint8Array([1, 2]));
    expect(written).toEqual([1, 2, 3, 4, 5, 6]);
    expect(writer.bytesWritten()).toBe(6);
  });

  it("ignores stale sequence numbers and clears pending chunks cleanly", async () => {
    const chunks: Uint8Array[] = [];
    const writer = new OrderedChunkWriter(async (chunk) => {
      chunks.push(chunk);
    });

    await writer.push(0, new Uint8Array([10, 20]));
    await writer.push(0, new Uint8Array([99, 99]));
    await writer.push(2, new Uint8Array([30]));
    await writer.push(1, new Uint8Array([25]));

    expect(chunks.map((c) => Array.from(c))).toEqual([[10, 20], [25], [30]]);
    expect(writer.bytesWritten()).toBe(4);

    await writer.push(5, new Uint8Array([77]));
    writer.clear();
    await writer.push(3, new Uint8Array([40]));
    await writer.push(4, new Uint8Array([50]));
    expect(writer.bytesWritten()).toBe(6);
  });

  it("rejects out-of-order chunks when pending buffer exceeds maxPendingBytes", async () => {
    const writer = new OrderedChunkWriter(() => {}, 4);
    await writer.push(1, new Uint8Array([1, 2, 3]));
    await expect(writer.push(2, new Uint8Array([4, 5]))).rejects.toThrow("ERR_STORAGE_FAILED");
  });
});
