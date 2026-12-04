import { toHex } from "@/crypto/derive";
import {
  createRawImageUrls,
  sanitizeFilename,
  triggerOctetStreamDownload,
} from "@/storage/sanitize";
import type { ChatItem, ImageHeaderPayload } from "@/types/protocol";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export async function encodeInlineImage(file: File): Promise<{
  body: Uint8Array;
  byteLength: number;
  urls: { previewUrl: string; downloadUrl: string };
  chatItem: ChatItem;
} | null> {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  let rawImg;
  try {
    rawImg = await createRawImageUrls(rawBytes, file.type);
  } catch {
    return null;
  }

  const id = crypto.randomUUID();
  const header: ImageHeaderPayload = {
    id,
    name: sanitizeFilename(file.name),
    mime: file.type,
    width: rawImg.width,
    height: rawImg.height,
  };
  const headerBytes = TEXT_ENCODER.encode(JSON.stringify(header));
  const body = new Uint8Array(4 + headerBytes.length + rawBytes.length);
  new DataView(body.buffer).setUint32(0, headerBytes.length, false);
  body.set(headerBytes, 4);
  body.set(rawBytes, 4 + headerBytes.length);

  return {
    body,
    byteLength: rawBytes.byteLength,
    urls: { previewUrl: rawImg.previewUrl, downloadUrl: rawImg.downloadUrl },
    chatItem: {
      id,
      sender: "self",
      kind: "image",
      name: header.name,
      width: rawImg.width,
      height: rawImg.height,
      bitmapUrl: rawImg.previewUrl,
      downloadUrl: rawImg.downloadUrl,
      size: rawBytes.byteLength,
      timestamp: Date.now(),
      read: false,
    },
  };
}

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
  } catch {
    const fallbackId = toHex(crypto.getRandomValues(new Uint8Array(16)));
    triggerOctetStreamDownload([imgBytes], safeName);
    return {
      chatItem: {
        id: header.id ?? fallbackId,
        sender: "peer",
        kind: "file",
        fileId: fallbackId,
        name: safeName,
        size: imgBytes.byteLength,
        progress: 100,
        status: "completed",
        timestamp: Date.now(),
        read: false,
      },
    };
  }
}
