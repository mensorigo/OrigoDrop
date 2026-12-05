export const ALLOWED_RASTER_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
]);

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv|mkv)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;

export function isAllowedRasterMime(mime: string): boolean {
  return ALLOWED_RASTER_MIMES.has(mime.toLowerCase());
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || VIDEO_EXT_RE.test(file.name.trim());
}

export function isRasterImageFile(file: File): boolean {
  return isAllowedRasterMime(file.type) || IMAGE_EXT_RE.test(file.name.trim());
}
