import { appConfig } from "@/config/app.config";
import { transferConfig } from "@/config/transfer.config";
import { StreamingSha256 } from "@/crypto/sha256";
import { AppError } from "@/errors/appError";
import { BufferedStreamWriter } from "@/storage/bufferedStreamWriter";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";
import { sanitizeFilename, triggerOctetStreamDownload } from "@/storage/sanitize";
import type { FileSink } from "@/storage/sink.interface";
import { ServiceWorkerSink } from "@/storage/sw.sink";

const OPFS_RESUME_DIR = "origodrop-resume";

function toPartFilename(fileId: string): string {
  const safeId = fileId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `${safeId || "part"}.part`;
}

export async function clearAllOpfsResumeFiles(): Promise<void> {
  if (typeof navigator === "undefined" || typeof navigator.storage?.getDirectory !== "function") {
    return;
  }
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(OPFS_RESUME_DIR, { recursive: true });
  } catch {}
}

export class OpfsResumeSink implements FileSink {
  private readonly streamBuf: BufferedStreamWriter;
  private readonly writer: OrderedChunkWriter;
  private writableClosed = false;
  private exported = false;

  private constructor(
    private readonly dir: FileSystemDirectoryHandle,
    private readonly handle: FileSystemFileHandle,
    private readonly writable: FileSystemWritableFileStream,
    private readonly partName: string,
    private readonly filename: string,
    private readonly expectedSize: number,
    readonly initialBytes: number,
  ) {
    this.streamBuf = new BufferedStreamWriter(
      async (merged) => {
        await this.writable.write(merged as Uint8Array<ArrayBuffer>);
      },
      transferConfig.diskWriteBufferBytes,
    );
    this.writer = new OrderedChunkWriter((chunk) => this.streamBuf.push(chunk));
  }

  static async create(
    fileId: string,
    filename: string,
    expectedSize: number,
  ): Promise<OpfsResumeSink> {
    if (typeof navigator === "undefined" || typeof navigator.storage?.getDirectory !== "function") {
      throw new AppError("ERR_STORAGE_FAILED", true, "OPFS unsupported");
    }
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_RESUME_DIR, { create: true });
    const partName = toPartFilename(fileId);
    const handle = await dir.getFileHandle(partName, { create: true });
    const existingFile = await handle.getFile();
    const existingSize = existingFile.size;
    const resumeOffset =
      existingSize > 0 && existingSize < expectedSize ? existingSize : 0;
    const writable = await handle.createWritable({ keepExistingData: resumeOffset > 0 });
    if (resumeOffset > 0) {
      await writable.seek(resumeOffset);
    }
    return new OpfsResumeSink(
      dir,
      handle,
      writable,
      partName,
      sanitizeFilename(filename),
      expectedSize,
      resumeOffset,
    );
  }

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    await this.writer.push(seq, data);
  }

  bytesWritten(): number {
    return this.initialBytes + this.writer.bytesWritten();
  }

  private async ensureWritableClosed(): Promise<void> {
    if (this.writableClosed) return;
    this.writableClosed = true;
    await this.streamBuf.flush();
    await this.writable.close();
  }

  private async removePartFile(): Promise<void> {
    try {
      await this.dir.removeEntry(this.partName);
    } catch {}
  }

  async computeSha256(): Promise<string> {
    await this.ensureWritableClosed();
    const file = await this.handle.getFile();
    const hasher = new StreamingSha256();
    const step = transferConfig.hashChunkBytes;
    let offset = 0;
    while (offset < file.size) {
      const end = Math.min(offset + step, file.size);
      const buf = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      hasher.update(buf);
      offset = end;
    }
    return hasher.digestHex();
  }

  async pause(): Promise<void> {
    this.writer.clear();
    try {
      await this.ensureWritableClosed();
    } catch {}
  }

  async close(): Promise<void> {
    this.writer.clear();
    await this.ensureWritableClosed();
    if (this.exported) return;
    this.exported = true;
    const file = await this.handle.getFile();
    try {
      if (this.expectedSize > appConfig.autoReceiveMaxBytes && "serviceWorker" in navigator) {
        const swSink = await ServiceWorkerSink.create(this.filename, file.size);
        try {
          const step = transferConfig.hashChunkBytes;
          let offset = 0;
          let seq = 0;
          while (offset < file.size) {
            const end = Math.min(offset + step, file.size);
            const buf = new Uint8Array(await file.slice(offset, end).arrayBuffer());
            await swSink.writeChunk(seq, buf);
            offset = end;
            seq += 1;
          }
          await swSink.close();
        } catch (err) {
          await swSink.abort();
          throw err;
        }
      } else {
        const buf = new Uint8Array(await file.arrayBuffer());
        triggerOctetStreamDownload([buf], this.filename);
      }
    } finally {
      await this.removePartFile();
    }
  }

  async abort(): Promise<void> {
    this.streamBuf.clear();
    this.writer.clear();
    if (!this.writableClosed) {
      this.writableClosed = true;
      try {
        await this.writable.abort();
      } catch {}
    }
    await this.removePartFile();
  }
}
