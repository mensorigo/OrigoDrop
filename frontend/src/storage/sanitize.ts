import { transferConfig } from "@/config/transfer.config";
import { isAllowedRasterMime } from "@/lib/media";
import { readRasterDimensions } from "@/storage/imageDimensions";

export { isAllowedRasterMime };

export interface RawImageUrls {
  previewUrl: string;
  downloadUrl: string;
  width: number;
  height: number;
}

const BIDI_CONTROL_RE = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const WINDOWS_RESERVED_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i;

export function sanitizeFilename(raw: string): string {
  const stripped = raw
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(BIDI_CONTROL_RE, "")
    .replace(/[/\\]+/g, "_")
    .replace(/\.\.+/g, ".")
    .replace(/["';]/g, "_")
    .trim()
    .replace(/[. ]+$/g, "");
  if (!stripped || stripped === "." || stripped === "..") {
    return "file.bin";
  }
  const safe = WINDOWS_RESERVED_RE.test(stripped) ? `_${stripped}` : stripped;
  return safe.slice(0, 180);
}

export async function createRawImageUrls(
  bytes: Uint8Array,
  mime: string,
): Promise<RawImageUrls> {
  if (!isAllowedRasterMime(mime)) {
    throw new Error("Unsupported image mime");
  }
  const preDims = readRasterDimensions(bytes, mime);
  if (
    preDims &&
    (preDims.width <= 0 ||
      preDims.height <= 0 ||
      preDims.width > transferConfig.maxInlineImageDim ||
      preDims.height > transferConfig.maxInlineImageDim ||
      preDims.width * preDims.height > transferConfig.maxInlineImagePixels)
  ) {
    throw new Error("Image dimensions exceed limit");
  }
  const previewBlob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
  const bitmap = await createImageBitmap(previewBlob);
  try {
    const width = bitmap.width;
    const height = bitmap.height;
    if (
      width <= 0 ||
      height <= 0 ||
      width > transferConfig.maxInlineImageDim ||
      height > transferConfig.maxInlineImageDim ||
      width * height > transferConfig.maxInlineImagePixels
    ) {
      throw new Error("Image dimensions exceed limit");
    }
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
  }, transferConfig.downloadUrlRevokeMs);
}
