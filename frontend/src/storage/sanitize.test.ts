import { describe, expect, it } from "vitest";
import { isAllowedRasterMime, sanitizeFilename } from "@/storage/sanitize";

describe("Media type routing and filename sanitization", () => {
  it("keeps standard raster images previewable while routing SVG and others to file mode", () => {
    expect(isAllowedRasterMime("image/png")).toBe(true);
    expect(isAllowedRasterMime("image/jpeg")).toBe(true);
    expect(isAllowedRasterMime("image/webp")).toBe(true);
    expect(isAllowedRasterMime("image/gif")).toBe(true);
    expect(isAllowedRasterMime("image/avif")).toBe(true);
    expect(isAllowedRasterMime("image/bmp")).toBe(true);
    expect(isAllowedRasterMime("image/svg+xml")).toBe(false);
    expect(isAllowedRasterMime("application/pdf")).toBe(false);
  });

  it("strips control chars and path traversal tokens from filenames", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("._._etc_passwd");
    expect(sanitizeFilename("photo\x00\"';.jpg")).toBe("photo___.jpg");
    expect(sanitizeFilename("..")).toBe("file.bin");
  });
});
