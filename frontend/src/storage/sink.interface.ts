export interface FileSink {
  writeChunk(seq: number, data: Uint8Array): Promise<void>;
  bytesWritten(): number;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface SavePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
  }) => Promise<FileSystemFileHandle>;
}

export function supportsFileSystemAccess(): boolean {
  const w = window as SavePickerWindow;
  return typeof w.showSaveFilePicker === "function";
}
