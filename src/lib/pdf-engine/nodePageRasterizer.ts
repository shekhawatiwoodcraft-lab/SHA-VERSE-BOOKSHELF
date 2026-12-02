import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { normalizeImageToRgba } from "./pngEncoder";
import { resolveSafeCachePath, sanitizeLocalTempDir } from "./pdfValidator";
import type { PageImagePayload } from "./ocrAdapter";

const execFileAsync = promisify(execFile);

let cachedPdftoppmAvailable: boolean | null = null;

export async function isPdftoppmAvailable(): Promise<boolean> {
  if (cachedPdftoppmAvailable !== null) return cachedPdftoppmAvailable;
  try {
    await execFileAsync("pdftoppm", ["-v"], { timeout: 2000 });
    cachedPdftoppmAvailable = true;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    // pdftoppm -v exits 0 on poppler-utils; ENOENT means binary is not installed
    cachedPdftoppmAvailable = code !== "ENOENT" && code !== undefined && code !== "EACCES" ? false : false;
  }
  return cachedPdftoppmAvailable;
}

export interface NodeRasterizeResult {
  rasterized: boolean;
  method: "pdftoppm" | "ctm-composite" | "xobject-direct" | "unavailable";
  images: PageImagePayload[];
  warning?: string;
}

interface PlacedImageOp {
  ctm: [number, number, number, number, number, number];
  name?: string;
  inlinePayload?: {
    data: Uint8Array | Uint8ClampedArray;
    width: number;
    height: number;
    kind?: number;
  };
}

function mulCtm(
  a: [number, number, number, number, number, number],
  b: [number, number, number, number, number, number],
): [number, number, number, number, number, number] {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

function invertAffine2x3(
  m: [number, number, number, number, number, number],
): [number, number, number, number, number, number] | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-8) return null;
  const invDet = 1 / det;
  const a = m[3] * invDet;
  const b = -m[1] * invDet;
  const c = -m[2] * invDet;
  const d = m[0] * invDet;
  const e = -(a * m[4] + c * m[5]);
  const f = -(b * m[4] + d * m[5]);
  return [a, b, c, d, e, f];
}

function fetchPdfjsPageImage(
  page: { objs: { get: (name: string, cb?: (v: unknown) => void) => unknown; has?: (name: string) => boolean } },
  imgName: string,
): Promise<{ data: Uint8Array | Uint8ClampedArray; width: number; height: number; kind?: number } | null> {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(null), 1500);
    try {
      if (typeof page.objs.has === "function" && page.objs.has(imgName)) {
        clearTimeout(timeout);
        const val = page.objs.get(imgName) as {
          data?: Uint8Array | Uint8ClampedArray;
          width?: number;
          height?: number;
          kind?: number;
        } | null;
        if (val?.data && val.width && val.height) {
          resolve({ data: new Uint8Array(val.data), width: val.width, height: val.height, kind: val.kind });
        } else {
          resolve(null);
        }
        return;
      }

      page.objs.get(imgName, (val: unknown) => {
        clearTimeout(timeout);
        const rec = val as {
          data?: Uint8Array | Uint8ClampedArray;
          width?: number;
          height?: number;
          kind?: number;
        } | null;
        if (rec?.data && rec.width && rec.height) {
          resolve({
            data: new Uint8Array(rec.data),
            width: rec.width,
            height: rec.height,
            kind: rec.kind,
          });
        } else {
          resolve(null);
        }
      });
    } catch {
      clearTimeout(timeout);
      resolve(null);
    }
  });
}

/**
 * Composites all placed raster image XObjects / inline images on a PDF page into an upright
 * full-page RGBA canvas at target DPI (handling rotated scans and multi-strip scanned pages),
 * or invokes `pdftoppm` when installed on the host for vector/damaged-font pages.
 */
export async function rasterizePdfPageInNode(params: {
  page: {
    getOperatorList: () => Promise<{ fnArray: number[]; argsArray?: unknown[][] }>;
    objs: { get: (name: string, cb?: (v: unknown) => void) => unknown; has?: (name: string) => boolean };
  };
  OPS: Record<string, number>;
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  pdfBytes?: Uint8Array;
  dpi?: number;
  forceFullPageRender?: boolean;
}): Promise<NodeRasterizeResult> {
  const { page, OPS, pageNumber, pageWidth, pageHeight, pdfBytes, dpi = 200, forceFullPageRender = false } = params;

  // 1) Collect placed image operations with exact CTMs from operator list
  const placedOps: PlacedImageOp[] = [];
  try {
    const ops = await page.getOperatorList();
    const stack: Array<[number, number, number, number, number, number]> = [];
    let ctm: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray?.[i] ?? [];
      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && args.length >= 6) {
        const m: [number, number, number, number, number, number] = [
          Number(args[0]) || 0,
          Number(args[1]) || 0,
          Number(args[2]) || 0,
          Number(args[3]) || 0,
          Number(args[4]) || 0,
          Number(args[5]) || 0,
        ];
        ctm = mulCtm(m, ctm);
      } else if (fn === OPS.paintImageXObject || fn === OPS.paintImageMaskXObject) {
        if (typeof args[0] === "string") {
          placedOps.push({ ctm: [...ctm], name: args[0] });
        }
      } else if (fn === OPS.paintInlineImageXObject) {
        const rec = args[0] as {
          data?: Uint8Array | Uint8ClampedArray;
          width?: number;
          height?: number;
          kind?: number;
        } | null;
        if (rec?.data && rec.width && rec.height) {
          placedOps.push({
            ctm: [...ctm],
            inlinePayload: {
              data: new Uint8Array(rec.data),
              width: rec.width,
              height: rec.height,
              kind: rec.kind,
            },
          });
        }
      }
    }
  } catch {
    /* fallback below */
  }

  // 2) If pdftoppm CLI is available and page requires full vector/damaged-glyph rasterization (or multi-layer)
  if ((forceFullPageRender || placedOps.length === 0) && pdfBytes && (await isPdftoppmAvailable())) {
    const tmpBase = path.join(os.tmpdir(), "shaverse-pdftoppm");
    sanitizeLocalTempDir(tmpBase);
    const jobTag = crypto.randomUUID();
    const pdfPath = resolveSafeCachePath(tmpBase, `${jobTag}.pdf`);
    const outPrefix = resolveSafeCachePath(tmpBase, `${jobTag}_p${pageNumber}`);
    try {
      fs.writeFileSync(pdfPath, pdfBytes, { mode: 0o600 });
      await execFileAsync(
        "pdftoppm",
        ["-png", "-r", String(dpi), "-f", String(pageNumber), "-l", String(pageNumber), "-singlefile", pdfPath, outPrefix],
        { timeout: 20_000 },
      );
      const pngPath = `${outPrefix}.png`;
      if (fs.existsSync(pngPath)) {
        const pngBuffer = fs.readFileSync(pngPath);
        return {
          rasterized: true,
          method: "pdftoppm",
          images: [{ data: new Uint8Array(0), width: 1, height: 1, pngBuffer }],
        };
      }
    } catch {
      /* fall through to pure-Node compositor */
    } finally {
      try {
        if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
        if (fs.existsSync(`${outPrefix}.png`)) fs.unlinkSync(`${outPrefix}.png`);
      } catch {
        /* ignore cleanup */
      }
    }
  }

  if (placedOps.length === 0) {
    return {
      rasterized: false,
      method: "unavailable",
      images: [],
      warning: `Page ${pageNumber} requires full-page rasterization, but no raster XObjects or native pdftoppm binary were present.`,
    };
  }

  // Resolve pixel payloads
  const resolvedOps: Array<{
    ctm: [number, number, number, number, number, number];
    payload: { data: Uint8Array | Uint8ClampedArray; width: number; height: number; kind?: number };
  }> = [];

  for (const op of placedOps.slice(0, 12)) {
    const payload = op.inlinePayload ?? (op.name ? await fetchPdfjsPageImage(page, op.name) : null);
    if (payload && payload.width >= 16 && payload.height >= 16) {
      resolvedOps.push({ ctm: op.ctm, payload });
    }
  }

  if (resolvedOps.length === 0) {
    return {
      rasterized: false,
      method: "unavailable",
      images: [],
    };
  }

  // Fast crisp path: single upright, unrotated XObject image preserves native high-contrast glyphs
  if (resolvedOps.length === 1 && !forceFullPageRender) {
    const [a, b, c, d] = resolvedOps[0].ctm;
    const isUpright = Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3 && a > 0 && d > 0;
    if (isUpright) {
      return {
        rasterized: true,
        method: "xobject-direct",
        images: [resolvedOps[0].payload],
      };
    }
  }

  // Composite multiple strips or rotated/scaled XObjects into an upright page RGBA canvas
  const baseScale = Math.min(2.6, Math.max(1.2, dpi / 72));
  const targetW = Math.min(1800, Math.max(200, Math.round(pageWidth * baseScale)));
  const targetH = Math.min(2400, Math.max(200, Math.round(pageHeight * baseScale)));
  const scaleX = targetW / Math.max(1, pageWidth);
  const scaleY = targetH / Math.max(1, pageHeight);

  const canvas = new Uint8ClampedArray(targetW * targetH * 4);
  canvas.fill(255); // opaque white page paper background

  for (const { ctm, payload } of resolvedOps) {
    const srcRgba = normalizeImageToRgba(payload);
    const inv = invertAffine2x3(ctm);
    if (!inv) continue;

    // Bounding corners of unit square [0..1]x[0..1] mapped to PDF page space
    const corners = [
      [ctm[4], ctm[5]],
      [ctm[0] + ctm[4], ctm[1] + ctm[5]],
      [ctm[2] + ctm[4], ctm[3] + ctm[5]],
      [ctm[0] + ctm[2] + ctm[4], ctm[1] + ctm[3] + ctm[5]],
    ];
    const minPdfX = Math.max(0, Math.min(...corners.map((p) => p[0])));
    const maxPdfX = Math.min(pageWidth, Math.max(...corners.map((p) => p[0])));
    const minPdfY = Math.max(0, Math.min(...corners.map((p) => p[1])));
    const maxPdfY = Math.min(pageHeight, Math.max(...corners.map((p) => p[1])));

    const pxStart = Math.max(0, Math.floor(minPdfX * scaleX));
    const pxEnd = Math.min(targetW - 1, Math.ceil(maxPdfX * scaleX));
    // Canvas y=0 is top (PDF y = pageHeight)
    const pyStart = Math.max(0, Math.floor((pageHeight - maxPdfY) * scaleY));
    const pyEnd = Math.min(targetH - 1, Math.ceil((pageHeight - minPdfY) * scaleY));

    for (let py = pyStart; py <= pyEnd; py++) {
      const pdfY = pageHeight - (py + 0.5) / scaleY;
      for (let px = pxStart; px <= pxEnd; px++) {
        const pdfX = (px + 0.5) / scaleX;
        const u = inv[0] * pdfX + inv[2] * pdfY + inv[4];
        const v = inv[1] * pdfX + inv[3] * pdfY + inv[5];
        if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;

        const sx = Math.min(payload.width - 1, Math.floor(u * payload.width));
        // PDF image coordinates: v=1 is top row (row 0 in decoded raster buffer), v=0 is bottom row
        const sy = Math.min(payload.height - 1, Math.floor((1 - v) * payload.height));
        const sIdx = (sy * payload.width + sx) * 4;
        const alpha = srcRgba[sIdx + 3] / 255;
        if (alpha <= 0.01) continue;

        const dIdx = (py * targetW + px) * 4;
        if (alpha >= 0.99) {
          canvas[dIdx] = srcRgba[sIdx];
          canvas[dIdx + 1] = srcRgba[sIdx + 1];
          canvas[dIdx + 2] = srcRgba[sIdx + 2];
          canvas[dIdx + 3] = 255;
        } else {
          canvas[dIdx] = Math.round(srcRgba[sIdx] * alpha + canvas[dIdx] * (1 - alpha));
          canvas[dIdx + 1] = Math.round(srcRgba[sIdx + 1] * alpha + canvas[dIdx + 1] * (1 - alpha));
          canvas[dIdx + 2] = Math.round(srcRgba[sIdx + 2] * alpha + canvas[dIdx + 2] * (1 - alpha));
          canvas[dIdx + 3] = 255;
        }
      }
    }
  }

  return {
    rasterized: true,
    method: "ctm-composite",
    images: [{ data: canvas, width: targetW, height: targetH, kind: 3 }],
  };
}
