import { isAllowedRasterMime } from "@/storage/sanitize";

const IMAGE_DIRECT_MAX_BYTES = 10 * 1024 * 1024;

export interface MediaFileHandlers {
  onSendImage: (file: File) => Promise<void>;
  onSendFile: (file: File) => Promise<void>;
}

export async function dispatchMediaFiles(
  files: FileList | File[] | null,
  handlers: MediaFileHandlers,
): Promise<void> {
  if (!files) return;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (isAllowedRasterMime(file.type) && file.size <= IMAGE_DIRECT_MAX_BYTES) {
      await handlers.onSendImage(file);
    } else {
      await handlers.onSendFile(file);
    }
  }
}
