import { AppError } from "@/errors/appError";
import { sanitizeFilename } from "@/storage/sanitize";
import type { FileSink, SavePickerWindow } from "@/storage/sink.interface";

export class FileSystemAccessSink implements FileSink {
  private nextSeq = 0;
  private written = 0;
  private readonly pending = new Map<number, Uint8Array>();

  private constructor(
    private readonly writable: FileSystemWritableFileStream,
    readonly savedName: string,
  ) {}

  static async create(suggestedName: string): Promise<FileSystemAccessSink> {
    const picker = (window as SavePickerWindow).showSaveFilePicker;
    if (!picker) {
      throw new AppError("ERR_STORAGE_FAILED", true, "FSA unsupported");
    }
    const handle = await picker({ suggestedName: sanitizeFilename(suggestedName) });
    const writable = await handle.createWritable();
    return new FileSystemAccessSink(writable, handle.name);
  }

  static async createInDirectory(
    dir: FileSystemDirectoryHandle,
    suggestedName: string,
    usedNames?: Set<string>,
  ): Promise<FileSystemAccessSink> {
    const baseName = sanitizeFilename(suggestedName);
    let finalName = baseName;
    if (usedNames) {
      const dotIdx = baseName.lastIndexOf(".");
      const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
      const ext = dotIdx > 0 ? baseName.slice(dotIdx) : "";
      let counter = 1;
      while (usedNames.has(finalName.toLowerCase())) {
        finalName = `${stem} (${counter})${ext}`;
        counter += 1;
      }
      usedNames.add(finalName.toLowerCase());
    }
    const handle = await dir.getFileHandle(finalName, { create: true });
    const writable = await handle.createWritable();
    return new FileSystemAccessSink(writable, finalName);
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
