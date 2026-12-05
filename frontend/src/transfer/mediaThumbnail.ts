import { isAllowedRasterMime } from "@/storage/sanitize";

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv|mkv)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const MAX_THUMB_DIM = 360;
const MAX_THUMB_DATA_URL_LEN = 48_000;
const MAX_IMAGE_THUMB_SOURCE_BYTES = 50 * 1024 * 1024;
const EXTRACT_TIMEOUT_MS = 4000;

export type MediaPreviewKind = "image" | "video";

export interface MediaThumbnailResult {
  thumbnail: string;
  mediaKind: MediaPreviewKind;
  duration?: number;
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || VIDEO_EXT_RE.test(file.name.trim());
}

export function isRasterImageFile(file: File): boolean {
  return isAllowedRasterMime(file.type) || IMAGE_EXT_RE.test(file.name.trim());
}

export function isSafeThumbnailDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 64_000 &&
    (value.startsWith("data:image/jpeg;base64,") || value.startsWith("data:image/webp;base64,"))
  );
}

function encodeCanvasThumbnail(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
): string | null {
  if (!srcWidth || !srcHeight) return null;
  const scale = Math.min(1, MAX_THUMB_DIM / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, width, height);
  const qualities = [0.72, 0.55, 0.4];
  for (const q of qualities) {
    const dataUrl = canvas.toDataURL("image/jpeg", q);
    if (dataUrl && dataUrl.length <= MAX_THUMB_DATA_URL_LEN) {
      return dataUrl;
    }
  }
  return null;
}

async function extractImageThumbnail(file: File): Promise<MediaThumbnailResult | null> {
  if (
    file.size > MAX_IMAGE_THUMB_SOURCE_BYTES ||
    typeof document === "undefined" ||
    typeof createImageBitmap !== "function"
  ) {
    return null;
  }
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const thumbnail = encodeCanvasThumbnail(bitmap, bitmap.width, bitmap.height);
    if (!thumbnail) return null;
    return { thumbnail, mediaKind: "image" };
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

async function extractVideoThumbnail(file: File): Promise<MediaThumbnailResult | null> {
  if (typeof document === "undefined") {
    return null;
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";

  try {
    return await new Promise<MediaThumbnailResult | null>((resolve) => {
      let settled = false;
      const finish = (result: MediaThumbnailResult | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.onseeked = null;
        video.onloadeddata = null;
        video.onerror = null;
        resolve(result);
      };

      const captureFrame = () => {
        if (settled) return;
        const thumbnail = encodeCanvasThumbnail(video, video.videoWidth, video.videoHeight);
        if (!thumbnail) {
          finish(null);
          return;
        }
        const rawDuration = video.duration;
        const duration =
          Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : undefined;
        finish({ thumbnail, mediaKind: "video", duration });
      };

      const captureAfterPaint = () => {
        window.requestAnimationFrame(() => captureFrame());
      };

      const timer = window.setTimeout(() => finish(null), EXTRACT_TIMEOUT_MS);

      video.onerror = () => finish(null);
      video.onloadeddata = () => {
        video.onloadeddata = null;
        const target =
          Number.isFinite(video.duration) && video.duration > 0.2
            ? Math.min(0.5, video.duration * 0.1)
            : 0;
        if (target > 0) {
          video.onseeked = captureAfterPaint;
          try {
            video.currentTime = target;
          } catch {
            captureAfterPaint();
          }
        } else {
          captureAfterPaint();
        }
      };

      video.src = objectUrl;
      video.load();
    });
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export async function extractMediaThumbnail(file: File): Promise<MediaThumbnailResult | null> {
  if (isRasterImageFile(file)) {
    return extractImageThumbnail(file);
  }
  if (isVideoFile(file)) {
    return extractVideoThumbnail(file);
  }
  return null;
}
