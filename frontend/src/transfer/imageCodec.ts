import { AppError } from "@/errors/appError";
import { createRawImageUrls, sanitizeFilename } from "@/storage/sanitize";
import type { ChatItem, ImageHeaderPayload } from "@/types/protocol";

const TEXT_DECODER = new TextDecoder();

export async function decodeInlineImage(plaintext: Uint8Array): Promise<{
  urls?: { previewUrl: string; downloadUrl: string };
  chatItem: ChatItem;
}> {
  const view = new DataView(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength);
  const headerLen = view.getUint32(0, false);
  const headerJson = TEXT_DECODER.decode(plaintext.subarray(4, 4 + headerLen));
  const header = JSON.parse(headerJson) as ImageHeaderPayload;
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
