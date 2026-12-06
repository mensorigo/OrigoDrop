export interface RasterDimensions {
  width: number;
  height: number;
}

function readUint16LE(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

function readUint16BE(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}

function readUint32BE(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function readInt32LE(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
}

function readPng(b: Uint8Array): RasterDimensions | null {
  if (b.byteLength < 24) return null;
  if (b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  return { width: readUint32BE(b, 16), height: readUint32BE(b, 20) };
}

function readGif(b: Uint8Array): RasterDimensions | null {
  if (b.byteLength < 10) return null;
  if (b[0] !== 0x47 || b[1] !== 0x49 || b[2] !== 0x46) return null;
  return { width: readUint16LE(b, 6), height: readUint16LE(b, 8) };
}

function readBmp(b: Uint8Array): RasterDimensions | null {
  if (b.byteLength < 26) return null;
  if (b[0] !== 0x42 || b[1] !== 0x4d) return null;
  return { width: Math.abs(readInt32LE(b, 18)), height: Math.abs(readInt32LE(b, 22)) };
}

function readJpeg(b: Uint8Array): RasterDimensions | null {
  if (b.byteLength < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < b.byteLength) {
    if (b[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < b.byteLength && b[offset] === 0xff) offset += 1;
    if (offset >= b.byteLength) break;
    const marker = b[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > b.byteLength) break;
    const segLen = readUint16BE(b, offset);
    if (segLen < 2 || offset + segLen > b.byteLength) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7) {
      return {
        height: readUint16BE(b, offset + 3),
        width: readUint16BE(b, offset + 5),
      };
    }
    offset += segLen;
  }
  return null;
}

function readWebp(b: Uint8Array): RasterDimensions | null {
  if (b.byteLength < 30) return null;
  if (b[0] !== 0x52 || b[1] !== 0x49 || b[2] !== 0x46 || b[3] !== 0x46) return null;
  if (b[8] !== 0x57 || b[9] !== 0x45 || b[10] !== 0x42 || b[11] !== 0x50) return null;
  const tag = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (tag === "VP8 " && b.byteLength >= 30) {
    return {
      width: readUint16LE(b, 26) & 0x3fff,
      height: readUint16LE(b, 28) & 0x3fff,
    };
  }
  if (tag === "VP8L" && b.byteLength >= 25) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  if (tag === "VP8X" && b.byteLength >= 30) {
    const w = (b[24] | (b[25] << 8) | (b[26] << 16)) + 1;
    const h = (b[27] | (b[28] << 8) | (b[29] << 16)) + 1;
    return { width: w, height: h };
  }
  return null;
}

export function readRasterDimensions(bytes: Uint8Array, mime: string): RasterDimensions | null {
  const lower = mime.toLowerCase();
  if (lower === "image/png") return readPng(bytes);
  if (lower === "image/jpeg") return readJpeg(bytes);
  if (lower === "image/gif") return readGif(bytes);
  if (lower === "image/webp") return readWebp(bytes);
  if (lower === "image/bmp") return readBmp(bytes);
  return null;
}
