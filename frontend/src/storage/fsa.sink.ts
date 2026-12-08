import { transferConfig } from "@/config/transfer.config";
import { AppError } from "@/errors/appError";
import { BufferedStreamWriter } from "@/storage/bufferedStreamWriter";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";
import { sanitizeFilename } from "@/storage/sanitize";
import type { FileSink, SavePickerWindow } from "@/storage/sink.interface";

async function fileExistsInDirectory(
  dir: FileSystemDirectoryHandle,
  name: string,
): Promise<boolean> {
  try {
    await dir.getFileHandle(name, { create: false });
    return true;
  } catch {
    return false;
  }
}

export class FileSystemAccessSink implements FileSink {
  private readonly streamBuf: BufferedStreamWriter;
  private readonly writer: OrderedChunkWriter;

  private constructor(
    private readonly writable: FileSystemWritableFileStream,
    readonly savedName: string,
    private readonly cleanupDir?: FileSystemDirectoryHandle,
  ) {
    this.streamBuf = new BufferedStreamWriter(
      async (merged) => {
        await this.writable.write(merged as Uint8Array<ArrayBuffer>);
      },
      transferConfig.diskWriteBufferBytes,
    );
    this.writer = new OrderedChunkWriter((chunk) => this.streamBuf.push(chunk));
  }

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
    const dotIdx = baseName.lastIndexOf(".");
    const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
    const ext = dotIdx > 0 ? baseName.slice(dotIdx) : "";
    let finalName = baseName;
    let counter = 1;
    while (counter <= transferConfig.maxDuplicateFileSuffix) {
      const takenInBatch = usedNames?.has(finalName.toLowerCase()) ?? false;
      if (!takenInBatch && !(await fileExistsInDirectory(dir, finalName))) {
        break;
      }
      finalName = `${stem} (${counter})${ext}`;
      counter += 1;
    }
    const safeFinalName = sanitizeFilename(finalName);
    usedNames?.add(safeFinalName.toLowerCase());
    const handle = await dir.getFileHandle(safeFinalName, { create: true });
    const writable = await handle.createWritable();
    return new FileSystemAccessSink(writable, safeFinalName, dir);
  }

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    await this.writer.push(seq, data);
  }

  bytesWritten(): number {
    return this.writer.bytesWritten();
  }

  async close(): Promise<void> {
    await this.streamBuf.flush();
    this.writer.clear();
    await this.writable.close();
  }

  async abort(): Promise<void> {
    this.streamBuf.clear();
    this.writer.clear();
    try {
      await this.writable.abort();
    } catch {}
    if (this.cleanupDir) {
      try {
        await this.cleanupDir.removeEntry(this.savedName);
      } catch {}
    }
  }
}
