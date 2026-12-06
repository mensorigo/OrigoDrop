import { appConfig } from "@/config/app.config";
import { AppError } from "@/errors/appError";
import { MemoryBlobSink } from "@/storage/blob.sink";
import { FileSystemAccessSink } from "@/storage/fsa.sink";
import { supportsFileSystemAccess, type FileSink } from "@/storage/sink.interface";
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
): Promise<{ sink: FileSink; addedMemoryBytes: number; savedLocation?: string }> {
  if (supportsFileSystemAccess()) {
    const fsaSink = await FileSystemAccessSink.create(meta.name);
    return {
      sink: fsaSink,
      addedMemoryBytes: 0,
      savedLocation: fsaSink.savedName,
    };
  }
  await assertBrowserStorageAvailable(meta.size);
  if (meta.size <= appConfig.autoReceiveMaxBytes) {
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
