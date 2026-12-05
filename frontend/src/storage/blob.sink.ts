import { AppError } from "@/errors/appError";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";
import { triggerOctetStreamDownload } from "@/storage/sanitize";
import type { FileSink } from "@/storage/sink.interface";

export class MemoryBlobSink implements FileSink {
  private readonly orderedChunks: Uint8Array[] = [];
  private readonly writer: OrderedChunkWriter;

  constructor(
    private readonly filename: string,
    private readonly maxBytes: number,
  ) {
    this.writer = new OrderedChunkWriter((chunk) => {
      if (this.writer.bytesWritten() + chunk.byteLength > this.maxBytes) {
        throw new AppError("ERR_STORAGE_FAILED", true, "Memory sink limit exceeded");
      }
      this.orderedChunks.push(chunk);
    });
  }

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    await this.writer.push(seq, data);
  }

  bytesWritten(): number {
    return this.writer.bytesWritten();
  }

  async close(): Promise<void> {
    this.writer.clear();
    triggerOctetStreamDownload(this.orderedChunks, this.filename);
    this.orderedChunks.length = 0;
  }

  async abort(): Promise<void> {
    this.writer.clear();
    this.orderedChunks.length = 0;
  }
}
