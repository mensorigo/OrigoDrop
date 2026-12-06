import { appConfig } from "@/config/app.config";
import { AppError } from "@/errors/appError";
import { MemoryBlobSink } from "@/storage/blob.sink";
import { FileSystemAccessSink } from "@/storage/fsa.sink";
import { OpfsResumeSink } from "@/storage/opfs.sink";
import {
  supportsFileSystemAccess,
  supportsOpfs,
  type FileSink,
} from "@/storage/sink.interface";
import { ServiceWorkerSink } from "@/storage/sw.sink";
import type { FileMetaPayload } from "@/types/protocol";

async function assertBrowserStorageAvailable(neededBytes: number): Promise<void> {
  if (neededBytes <= 0 || typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return;
  }
  try {
    const estimate = await navigator.storage.estimate();
    if (
      typeof estimate.quota === "number" &&
      typeof estimate.usage === "number" &&
      estimate.quota > 0 &&
      estimate.quota - estimate.usage < neededBytes
    ) {
      throw new AppError("ERR_STORAGE_FAILED", true, "Insufficient browser storage quota");
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
  }
}

export async function createReceiveSink(
  meta: FileMetaPayload,
  currentSessionMemUsed: number,
  options?: { skipFilePicker?: boolean },
): Promise<{ sink: FileSink; addedMemoryBytes: number; savedLocation?: string }> {
  if (!options?.skipFilePicker && supportsFileSystemAccess()) {
    try {
      const fsaSink = await FileSystemAccessSink.create(meta.name);
      return {
        sink: fsaSink,
        addedMemoryBytes: 0,
        savedLocation: fsaSink.savedName,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
    }
  }
  if (supportsOpfs()) {
    try {
      await assertBrowserStorageAvailable(meta.size);
      const opfsSink = await OpfsResumeSink.create(meta.fileId, meta.name, meta.size);
      return {
        sink: opfsSink,
        addedMemoryBytes: 0,
      };
    } catch {}
  }
  if (meta.size <= appConfig.autoReceiveMaxBytes) {
    await assertBrowserStorageAvailable(meta.size);
    if (currentSessionMemUsed + meta.size > appConfig.sessionMemoryMaxBytes) {
      throw new AppError("ERR_STORAGE_FAILED", true, "Session memory limit exceeded");
    }
    return {
      sink: new MemoryBlobSink(meta.name, appConfig.autoReceiveMaxBytes),
      addedMemoryBytes: meta.size,
    };
  }
  return {
    sink: await ServiceWorkerSink.create(meta.name, meta.size),
    addedMemoryBytes: 0,
  };
}
