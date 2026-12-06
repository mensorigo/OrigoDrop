import { transferConfig } from "@/config/transfer.config";
import { AppError } from "@/errors/appError";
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
  private readonly writer: OrderedChunkWriter;

  private constructor(
    private readonly writable: FileSystemWritableFileStream,
    readonly savedName: string,
    private readonly cleanupDir?: FileSystemDirectoryHandle,
  ) {
    this.writer = new OrderedChunkWriter(async (chunk) => {
      await this.writable.write(chunk as Uint8Array<ArrayBuffer>);
    });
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
    usedNames?.add(finalName.toLowerCase());
    const handle = await dir.getFileHandle(finalName, { create: true });
    const writable = await handle.createWritable();
    return new FileSystemAccessSink(writable, finalName, dir);
  }

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    await this.writer.push(seq, data);
  }

  bytesWritten(): number {
    return this.writer.bytesWritten();
  }

  async close(): Promise<void> {
    this.writer.clear();
    await this.writable.close();
  }

  async abort(): Promise<void> {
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
