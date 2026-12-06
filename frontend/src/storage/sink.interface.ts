export interface FileSink {
  readonly initialBytes?: number;
  writeChunk(seq: number, data: Uint8Array): Promise<void>;
  bytesWritten(): number;
  close(): Promise<void>;
  abort(): Promise<void>;
  pause?(): Promise<void>;
  computeSha256?(): Promise<string>;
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

export function supportsOpfs(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function";
}
