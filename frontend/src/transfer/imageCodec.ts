import { transferConfig } from "@/config/transfer.config";
import { AppError } from "@/errors/appError";
import { createRawImageUrls, sanitizeFilename } from "@/storage/sanitize";
import type { ChatItem, ImageHeaderPayload } from "@/types/protocol";

const TEXT_DECODER = new TextDecoder();

export async function decodeInlineImage(plaintext: Uint8Array): Promise<{
  urls?: { previewUrl: string; downloadUrl: string };
  chatItem: ChatItem;
}> {
  if (plaintext.byteLength < 4) {
    throw new AppError("ERR_STORAGE_FAILED", true, "Invalid inline image frame");
  }
  const view = new DataView(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength);
  const headerLen = view.getUint32(0, false);
  if (headerLen === 0 || headerLen > plaintext.byteLength - 4) {
    throw new AppError("ERR_STORAGE_FAILED", true, "Invalid inline image header length");
  }
  let header: ImageHeaderPayload;
  try {
    const headerJson = TEXT_DECODER.decode(plaintext.subarray(4, 4 + headerLen));
    header = JSON.parse(headerJson) as ImageHeaderPayload;
  } catch (err) {
    throw new AppError("ERR_STORAGE_FAILED", true, err);
  }
  if (!header || typeof header.name !== "string" || typeof header.mime !== "string") {
    throw new AppError("ERR_STORAGE_FAILED", true, "Malformed inline image header");
  }
  if (
    (typeof header.width === "number" &&
      (header.width <= 0 || header.width > transferConfig.maxInlineImageDim)) ||
    (typeof header.height === "number" &&
      (header.height <= 0 || header.height > transferConfig.maxInlineImageDim)) ||
    (typeof header.width === "number" &&
      typeof header.height === "number" &&
      header.width * header.height > transferConfig.maxInlineImagePixels)
  ) {
    throw new AppError("ERR_FRAME_TOO_LARGE", true, "Inline image dimensions exceed limit");
  }
  const imgBytes = plaintext.subarray(4 + headerLen);
  const safeName = sanitizeFilename(header.name);

  const messageId = header.id ?? crypto.randomUUID();
  try {
    const urls = await createRawImageUrls(imgBytes, header.mime);
    return {
      urls: { previewUrl: urls.previewUrl, downloadUrl: urls.downloadUrl },
      chatItem: {
        id: messageId,
        sender: "peer",
        kind: "image",
        name: safeName,
        width: urls.width,
        height: urls.height,
        bitmapUrl: urls.previewUrl,
        downloadUrl: urls.downloadUrl,
        size: imgBytes.byteLength,
        timestamp: Date.now(),
        read: false,
      },
    };
  } catch (err) {
    throw new AppError("ERR_STORAGE_FAILED", true, err);
  }
}
