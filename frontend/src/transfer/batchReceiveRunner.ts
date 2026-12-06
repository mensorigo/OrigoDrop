import { FileSystemAccessSink } from "@/storage/fsa.sink";
import {
  supportsDirectoryPicker,
  type FileSink,
  type SavePickerWindow,
} from "@/storage/sink.interface";
import {
  createBatchTracker,
  recordBatchOutcome,
  type SaveBatchTracker,
  type SaveResultNotice,
} from "@/transfer/receiveOfferCatalog";
import type { FileChatItem, FileMetaPayload } from "@/types/protocol";

export interface BatchReceiveRunnerDeps {
  openSinkAndStart: (meta: FileMetaPayload, sharedBatch?: SaveBatchTracker) => Promise<void>;
  startWithSink: (
    meta: FileMetaPayload,
    sink: FileSink,
    addedMemoryBytes: number,
    batch: SaveBatchTracker,
  ) => Promise<void>;
  onFileItemUpdate: (
    fileId: string,
    patch: Partial<Pick<FileChatItem, "progress" | "status" | "speedBytesPerSec">>,
  ) => void;
  onSaveResult?: (result: SaveResultNotice) => void;
}

export async function runBatchReceive(
  metas: FileMetaPayload[],
  deps: BatchReceiveRunnerDeps,
): Promise<void> {
  if (metas.length === 0) return;
  if (metas.length === 1) {
    await deps.openSinkAndStart(metas[0]);
    return;
  }

  if (supportsDirectoryPicker()) {
    const dirPicker = (window as SavePickerWindow).showDirectoryPicker!;
    const dirHandle = await dirPicker({ mode: "readwrite" });
    const usedNames = new Set<string>();
    const batch = createBatchTracker(metas.length, true, dirHandle.name);
    for (const meta of metas) {
      try {
        const sink = await FileSystemAccessSink.createInDirectory(dirHandle, meta.name, usedNames);
        await deps.startWithSink(meta, sink, 0, batch);
      } catch {
        recordBatchOutcome(batch, false, deps.onSaveResult);
        deps.onFileItemUpdate(meta.fileId, { status: "failed" });
      }
    }
    return;
  }

  const fallbackBatch = createBatchTracker(metas.length, false);
  for (const meta of metas) {
    try {
      await deps.openSinkAndStart(meta, fallbackBatch);
    } catch {
      recordBatchOutcome(fallbackBatch, false, deps.onSaveResult);
      deps.onFileItemUpdate(meta.fileId, { status: "failed" });
    }
  }
}
