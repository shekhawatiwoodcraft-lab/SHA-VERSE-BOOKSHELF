import zlib from "node:zlib";

// Precompute CRC32 table for valid PNG chunks (pure Node, zero native dependencies)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([len, typeBytes, data, crcBuf]);
}

/**
 * Normalizes PDF.js decoded image objects (1-channel Grayscale, 3-channel RGB,
 * or 4-channel RGBA) into standard 4-channel RGBA Uint8ClampedArray.
 */
export function normalizeImageToRgba(params: {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  kind?: number;
}): Uint8ClampedArray {
  const { data, width, height, kind } = params;
  const pixelCount = Math.max(1, width * height);
  const rgba = new Uint8ClampedArray(pixelCount * 4);

  // Explicit 4-channel RGBA (pdfjs ImageKind.RGBA_32BPP === 3 or inferred by byte length)
  if (data.length === pixelCount * 4) {
    rgba.set(data);
    return rgba;
  }

  // 3-channel RGB (pdfjs ImageKind.RGB_24BPP === 2)
  if (data.length === pixelCount * 3) {
    for (let p = 0; p < pixelCount; p++) {
      const s = p * 3;
      const d = p * 4;
      rgba[d] = data[s];
      rgba[d + 1] = data[s + 1];
      rgba[d + 2] = data[s + 2];
      rgba[d + 3] = 255;
    }
    return rgba;
  }

  // 8-bit grayscale
  if (data.length === pixelCount) {
    for (let p = 0; p < pixelCount; p++) {
      const v = data[p];
      const d = p * 4;
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = 255;
    }
    return rgba;
  }

  // 1-bpp packed monochrome bitmask (pdfjs ImageKind.GRAYSCALE_1BPP === 1)
  if (kind === 1 || data.length < pixelCount) {
    const bytesPerRow = Math.ceil(width / 8);
    for (let y = 0; y < height; y++) {
      const rowStart = y * bytesPerRow;
      for (let x = 0; x < width; x++) {
        const byteIdx = rowStart + (x >> 3);
        const bitIdx = 7 - (x & 7);
        const bit = byteIdx < data.length ? (data[byteIdx] >> bitIdx) & 1 : 1;
        const val = bit ? 255 : 0;
        const d = (y * width + x) * 4;
        rgba[d] = val;
        rgba[d + 1] = val;
        rgba[d + 2] = val;
        rgba[d + 3] = 255;
      }
    }
    return rgba;
  }

  return rgba;
}

/**
 * Encodes an RGBA pixel buffer into a standard PNG Buffer suitable for
 * headless Tesseract.js LSTM OCR in Node without native Cairo/Sharp binaries.
 */
export function encodeRgbaToPngBuffer(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Buffer {
  if (width <= 0 || height <= 0) {
    throw new Error("PNG width and height must be positive integers.");
  }
  const expected = width * height * 4;
  if (rgba.length < expected) {
    throw new Error(`RGBA buffer too short: expected ${expected}, got ${rgba.length}`);
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression method
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // interlace none

  const stride = width * 4;
  const rawScanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const outRow = y * (stride + 1);
    rawScanlines[outRow] = 0; // PNG filter type 0 (None)
    const inRow = y * stride;
    Buffer.from(rgba.buffer, rgba.byteOffset + inRow, stride).copy(rawScanlines, outRow + 1);
  }

  const compressed = zlib.deflateSync(rawScanlines, { level: 3 });

  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}
