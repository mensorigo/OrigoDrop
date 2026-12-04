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
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
  }) => Promise<FileSystemDirectoryHandle>;
}

export function supportsFileSystemAccess(): boolean {
  const w = window as SavePickerWindow;
  return typeof w.showSaveFilePicker === "function";
}

export function supportsDirectoryPicker(): boolean {
  const w = window as SavePickerWindow;
  return typeof w.showDirectoryPicker === "function";
}
