import { transferConfig } from "@/config/transfer.config";
import { AppError } from "@/errors/appError";

export class OrderedChunkWriter {
  private nextSeq = 0;
  private written = 0;
  private pendingBytes = 0;
  private readonly pending = new Map<number, Uint8Array>();

  constructor(
    private readonly onOrderedChunk: (chunk: Uint8Array) => Promise<void> | void,
    private readonly maxPendingBytes = transferConfig.maxPendingChunkBytes,
    private readonly maxPendingChunks = transferConfig.maxPendingChunks,
  ) {}

  async push(seq: number, data: Uint8Array): Promise<void> {
    if (!Number.isSafeInteger(seq) || seq < 0) {
      throw new AppError("ERR_BAD_REQUEST", true, "Invalid chunk sequence number");
    }
    if (seq < this.nextSeq || this.pending.has(seq)) {
      return;
    }
    if (
      this.pending.size >= this.maxPendingChunks ||
      this.pendingBytes + data.byteLength > this.maxPendingBytes
    ) {
      throw new AppError("ERR_STORAGE_FAILED", true, "Pending chunk buffer limit exceeded");
    }
    this.pending.set(seq, data);
    this.pendingBytes += data.byteLength;
    while (this.pending.has(this.nextSeq)) {
      const chunk = this.pending.get(this.nextSeq)!;
      this.pending.delete(this.nextSeq);
      this.pendingBytes -= chunk.byteLength;
      await this.onOrderedChunk(chunk);
      this.written += chunk.byteLength;
      this.nextSeq += 1;
    }
  }

  bytesWritten(): number {
    return this.written;
  }

  clear(): void {
    this.pending.clear();
    this.pendingBytes = 0;
  }
}
