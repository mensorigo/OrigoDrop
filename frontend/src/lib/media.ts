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

const EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
  mkv: "video/x-matroska",
};

export function inferMediaMime(filename: string, mediaKind?: "image" | "video"): string {
  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx !== -1) {
    const ext = filename.slice(dotIdx + 1).toLowerCase();
    const matched = EXT_TO_MIME[ext];
    if (matched) return matched;
  }
  if (mediaKind === "video") return "video/mp4";
  if (mediaKind === "image") return "image/jpeg";
  return "application/octet-stream";
}
