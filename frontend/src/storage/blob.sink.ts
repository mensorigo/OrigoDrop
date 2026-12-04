import { AppError } from "@/errors/appError";
import { triggerOctetStreamDownload } from "@/storage/sanitize";
import type { FileSink } from "@/storage/sink.interface";

export class MemoryBlobSink implements FileSink {
  private nextSeq = 0;
  private written = 0;
  private readonly pending = new Map<number, Uint8Array>();
  private readonly orderedChunks: Uint8Array[] = [];

  constructor(
    private readonly filename: string,
    private readonly maxBytes: number,
  ) {}

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    if (seq < this.nextSeq) {
      return;
    }
    this.pending.set(seq, data);
    while (this.pending.has(this.nextSeq)) {
      const chunk = this.pending.get(this.nextSeq)!;
      this.pending.delete(this.nextSeq);
      if (this.written + chunk.byteLength > this.maxBytes) {
        throw new AppError("ERR_STORAGE_FAILED", true, "Memory sink limit exceeded");
      }
      this.orderedChunks.push(chunk);
      this.written += chunk.byteLength;
      this.nextSeq += 1;
    }
  }

  bytesWritten(): number {
    return this.written;
  }

  async close(): Promise<void> {
    this.pending.clear();
    triggerOctetStreamDownload(this.orderedChunks, this.filename);
    this.orderedChunks.length = 0;
  }

  async abort(): Promise<void> {
    this.pending.clear();
    this.orderedChunks.length = 0;
  }
}
