const RASTER_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
]);

export interface RawImageUrls {
  previewUrl: string;
  downloadUrl: string;
  width: number;
  height: number;
}

export function sanitizeFilename(raw: string): string {
  const stripped = raw
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[/\\]+/g, "_")
    .replace(/\.\.+/g, ".")
    .replace(/["';]/g, "_")
    .trim();
  if (!stripped || stripped === "." || stripped === "..") {
    return "file.bin";
  }
  return stripped.slice(0, 180);
}

export function isAllowedRasterMime(mime: string): boolean {
  return RASTER_IMAGE_MIMES.has(mime.toLowerCase());
}

export async function createRawImageUrls(
  bytes: Uint8Array,
  mime: string,
): Promise<RawImageUrls> {
  if (!isAllowedRasterMime(mime)) {
    throw new Error("Unsupported image mime");
  }
  const previewBlob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
  const bitmap = await createImageBitmap(previewBlob);
  try {
    const width = bitmap.width;
    const height = bitmap.height;
    const downloadBlob = new Blob([bytes as Uint8Array<ArrayBuffer>], {
      type: "application/octet-stream",
    });
    return {
      previewUrl: URL.createObjectURL(previewBlob),
      downloadUrl: URL.createObjectURL(downloadBlob),
      width,
      height,
    };
  } finally {
    bitmap.close();
  }
}

export function triggerOctetStreamDownload(chunks: Uint8Array[], filename: string): void {
  const safeName = sanitizeFilename(filename);
  const blob = new Blob(chunks as BlobPart[], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeName;
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 15000);
}
