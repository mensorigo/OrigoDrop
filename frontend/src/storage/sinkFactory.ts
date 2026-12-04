import { appConfig } from "@/config/app.config";
import { AppError } from "@/errors/appError";
import { MemoryBlobSink } from "@/storage/blob.sink";
import { FileSystemAccessSink } from "@/storage/fsa.sink";
import { supportsFileSystemAccess, type FileSink } from "@/storage/sink.interface";
import { ServiceWorkerSink } from "@/storage/sw.sink";
import type { FileMetaPayload } from "@/types/protocol";

export async function createReceiveSink(
  meta: FileMetaPayload,
  isAutoSmall: boolean,
  currentSessionMemUsed: number,
): Promise<{ sink: FileSink; addedMemoryBytes: number }> {
  if (isAutoSmall) {
    if (currentSessionMemUsed + meta.size > appConfig.sessionMemoryMaxBytes) {
      throw new AppError("ERR_STORAGE_FAILED", true);
    }
    return {
      sink: new MemoryBlobSink(meta.name, appConfig.autoReceiveMaxBytes),
      addedMemoryBytes: meta.size,
    };
  }
  if (supportsFileSystemAccess()) {
    return {
      sink: await FileSystemAccessSink.create(meta.name),
      addedMemoryBytes: 0,
    };
  }
  return {
    sink: await ServiceWorkerSink.create(meta.name, meta.size),
    addedMemoryBytes: 0,
  };
}
