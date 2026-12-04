import { AppError } from "@/errors/appError";
import { sanitizeFilename } from "@/storage/sanitize";
import type { FileSink, SavePickerWindow } from "@/storage/sink.interface";

export class FileSystemAccessSink implements FileSink {
  private nextSeq = 0;
  private written = 0;
  private readonly pending = new Map<number, Uint8Array>();

  private constructor(private readonly writable: FileSystemWritableFileStream) {}

  static async create(suggestedName: string): Promise<FileSystemAccessSink> {
    const picker = (window as SavePickerWindow).showSaveFilePicker;
    if (!picker) {
      throw new AppError("ERR_STORAGE_FAILED", true, "FSA unsupported");
    }
    const handle = await picker({ suggestedName: sanitizeFilename(suggestedName) });
    const writable = await handle.createWritable();
    return new FileSystemAccessSink(writable);
  }

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    if (seq < this.nextSeq) {
      return;
    }
    this.pending.set(seq, data);
    while (this.pending.has(this.nextSeq)) {
      const chunk = this.pending.get(this.nextSeq)!;
      this.pending.delete(this.nextSeq);
      await this.writable.write(chunk as Uint8Array<ArrayBuffer>);
      this.written += chunk.byteLength;
      this.nextSeq += 1;
    }
  }

  bytesWritten(): number {
    return this.written;
  }

  async close(): Promise<void> {
    await this.writable.close();
  }

  async abort(): Promise<void> {
    this.pending.clear();
    await this.writable.abort();
  }
}
