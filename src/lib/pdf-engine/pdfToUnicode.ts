import zlib from "node:zlib";

export interface ParsedToUnicodeCMap {
  codeLengths: number[];
  map: Map<number, string>;
}

export interface RecoveredPdfTextItem {
  str: string;
  transform: number[];
  width: number;
  fontName: string;
}

interface PdfObjectRecord {
  id: number;
  dictText: string;
  streamData?: Buffer;
}

export interface PdfToUnicodeContext {
  hasToUnicodeFonts: boolean;
  pageCount: number;
  getPageFontCMaps: (pageNumber: number) => Map<string, ParsedToUnicodeCMap>;
  getPageContentStream: (pageNumber: number) => Buffer | null;
}

function decodeUtf16BeHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean) return "";
  const padded = clean.length % 4 === 0 ? clean : clean.padStart(Math.ceil(clean.length / 4) * 4, "0");
  const units: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const val = Number.parseInt(padded.slice(i, i + 4), 16);
    if (Number.isFinite(val) && val !== 0) {
      units.push(val);
    }
  }
  return units.length > 0 ? String.fromCharCode(...units) : "";
}

export function parseToUnicodeCMapStream(cmapText: string): ParsedToUnicodeCMap {
  const map = new Map<number, string>();
  const codeLengthsSet = new Set<number>();

  // 1) codespacerange -> byte lengths (e.g. <00> <FF> => 1 byte, <0000> <FFFF> => 2 bytes)
  const csBlocks = cmapText.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g);
  for (const blk of csBlocks) {
    const hexTokens = Array.from(blk[1].matchAll(/<([0-9A-Fa-f\s]+)>/g));
    for (const tok of hexTokens) {
      const len = tok[1].replace(/\s+/g, "").length;
      if (len >= 2 && len % 2 === 0) {
        codeLengthsSet.add(len / 2);
      }
    }
  }

  // 2) beginbfchar -> <src> <dst>
  const bfCharBlocks = cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const blk of bfCharBlocks) {
    const pairs = blk[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g);
    for (const pair of pairs) {
      const srcClean = pair[1].replace(/\s+/g, "");
      const code = Number.parseInt(srcClean, 16);
      if (!Number.isFinite(code)) continue;
      if (srcClean.length >= 2 && srcClean.length % 2 === 0) {
        codeLengthsSet.add(srcClean.length / 2);
      }
      const unicode = decodeUtf16BeHex(pair[2]);
      if (unicode) {
        map.set(code, unicode);
      }
    }
  }

  // 3) beginbfrange -> <lo> <hi> <dstStart> OR <lo> <hi> [<d1> <d2> ...]
  const bfRangeBlocks = cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const blk of bfRangeBlocks) {
    const body = blk[1];
    const arrayRanges = body.matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*\[([\s\S]*?)\]/g);
    for (const rng of arrayRanges) {
      const loClean = rng[1].replace(/\s+/g, "");
      const hiClean = rng[2].replace(/\s+/g, "");
      const lo = Number.parseInt(loClean, 16);
      const hi = Number.parseInt(hiClean, 16);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo || hi - lo > 4096) continue;
      if (loClean.length >= 2 && loClean.length % 2 === 0) {
        codeLengthsSet.add(loClean.length / 2);
      }
      const dsts = Array.from(rng[3].matchAll(/<([0-9A-Fa-f\s]+)>/g));
      for (let idx = 0; idx < dsts.length && lo + idx <= hi; idx++) {
        const unicode = decodeUtf16BeHex(dsts[idx][1]);
        if (unicode) map.set(lo + idx, unicode);
      }
    }

    const strippedBody = body.replace(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*\[[\s\S]*?\]/g, "");
    const directRanges = strippedBody.matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g);
    for (const rng of directRanges) {
      const loClean = rng[1].replace(/\s+/g, "");
      const hiClean = rng[2].replace(/\s+/g, "");
      const dstClean = rng[3].replace(/\s+/g, "");
      const lo = Number.parseInt(loClean, 16);
      const hi = Number.parseInt(hiClean, 16);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo || hi - lo > 4096) continue;
      if (loClean.length >= 2 && loClean.length % 2 === 0) {
        codeLengthsSet.add(loClean.length / 2);
      }
      const baseDecoded = decodeUtf16BeHex(dstClean);
      const codePoints = Array.from(baseDecoded);
      if (codePoints.length === 0) continue;
      const lastCp = codePoints[codePoints.length - 1].codePointAt(0);
      if (lastCp === undefined) continue;
      const prefix = codePoints.slice(0, -1).join("");
      for (let c = lo; c <= hi; c++) {
        const nextCp = lastCp + (c - lo);
        if (nextCp > 0x10ffff) break;
        const unicode = prefix + String.fromCodePoint(nextCp);
        if (unicode) map.set(c, unicode);
      }
    }
  }

  const codeLengths = Array.from(codeLengthsSet).sort((a, b) => b - a);
  if (codeLengths.length === 0) codeLengths.push(1);
  return { codeLengths, map };
}

function maybeDecompressStream(dictText: string, rawStream: Buffer): Buffer {
  if (/\/FlateDecode\b/.test(dictText)) {
    try {
      return zlib.inflateSync(rawStream);
    } catch {
      try {
        return zlib.inflateRawSync(rawStream);
      } catch {
        return rawStream;
      }
    }
  }
  return rawStream;
}

function parsePdfObjects(pdfBytes: Uint8Array): Map<number, PdfObjectRecord> {
  const objects = new Map<number, PdfObjectRecord>();
  const rawBuf = Buffer.from(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
  const latin1 = rawBuf.toString("latin1");

  const objHeaderRe = /(?:^|[\r\n])\s*(\d+)\s+\d+\s+obj\b/g;
  let match: RegExpExecArray | null;
  while ((match = objHeaderRe.exec(latin1)) !== null) {
    const id = Number.parseInt(match[1], 10);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = latin1.indexOf("endobj", bodyStart);
    if (endObjIdx < 0) continue;

    const streamKwIdx = latin1.indexOf("stream", bodyStart);
    if (streamKwIdx >= 0 && streamKwIdx < endObjIdx) {
      const dictText = latin1.slice(bodyStart, streamKwIdx);
      let dataStart = streamKwIdx + 6;
      if (latin1[dataStart] === "\r" && latin1[dataStart + 1] === "\n") dataStart += 2;
      else if (latin1[dataStart] === "\n" || latin1[dataStart] === "\r") dataStart += 1;

      // Respect explicit numeric /Length if present so binary stream data containing "endstream" isn't truncated
      const lengthMatch = /\/Length\s+(\d+)\b/.exec(dictText);
      let streamEnd = -1;
      if (lengthMatch) {
        const declaredLen = Number.parseInt(lengthMatch[1], 10);
        if (Number.isFinite(declaredLen) && declaredLen >= 0 && dataStart + declaredLen <= rawBuf.length) {
          streamEnd = dataStart + declaredLen;
        }
      }
      if (streamEnd < 0) {
        const esIdx = latin1.indexOf("endstream", dataStart);
        if (esIdx >= 0 && esIdx <= endObjIdx) {
          streamEnd = esIdx;
          while (
            streamEnd > dataStart &&
            (rawBuf[streamEnd - 1] === 0x0a || rawBuf[streamEnd - 1] === 0x0d)
          ) {
            streamEnd -= 1;
          }
        }
      }

      const streamData =
        streamEnd >= dataStart
          ? maybeDecompressStream(dictText, rawBuf.subarray(dataStart, streamEnd))
          : undefined;
      objects.set(id, { id, dictText, streamData });
    } else {
      const dictText = latin1.slice(bodyStart, endObjIdx);
      objects.set(id, { id, dictText });
    }
  }

  return objects;
}

function resolveRefId(text: string): number | null {
  const m = /(\d+)\s+\d+\s+R/.exec(text);
  return m ? Number.parseInt(m[1], 10) : null;
}

function extractBalancedDict(text: string, keyPattern: RegExp): string | null {
  const m = keyPattern.exec(text);
  if (!m) return null;
  const start = text.indexOf("<<", m.index + m[0].length);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === "<" && text[i + 1] === "<") {
      depth += 1;
      i += 1;
    } else if (text[i] === ">" && text[i + 1] === ">") {
      depth -= 1;
      i += 1;
      if (depth === 0) {
        return text.slice(start + 2, i - 1);
      }
    }
  }
  return null;
}

function collectFontCMapsFromResources(
  resourcesText: string,
  objects: Map<number, PdfObjectRecord>,
  cmapCache: Map<number, ParsedToUnicodeCMap>,
): Map<string, ParsedToUnicodeCMap> {
  const out = new Map<string, ParsedToUnicodeCMap>();
  let resBody = resourcesText;
  const resRef = /^\s*(\d+)\s+\d+\s+R/.exec(resBody);
  if (resRef) {
    const resObj = objects.get(Number.parseInt(resRef[1], 10));
    if (resObj) resBody = resObj.dictText;
  }

  let fontDictText = extractBalancedDict(resBody, /\/Font\b/);
  if (!fontDictText) {
    const fontRefMatch = /\/Font\s+(\d+)\s+\d+\s+R/.exec(resBody);
    if (fontRefMatch) {
      fontDictText = objects.get(Number.parseInt(fontRefMatch[1], 10))?.dictText ?? null;
    }
  }
  if (!fontDictText) return out;

  const fontEntries = fontDictText.matchAll(/\/([A-Za-z0-9._+-]+)\s+(\d+)\s+\d+\s+R/g);
  for (const entry of fontEntries) {
    const fontName = entry[1];
    const fontObjId = Number.parseInt(entry[2], 10);
    const fontObj = objects.get(fontObjId);
    if (!fontObj) continue;

    let toUnicodeRefMatch = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(fontObj.dictText);
    if (!toUnicodeRefMatch) {
      // Check DescendantFonts for Type0 CID fonts
      const descMatch = /\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/.exec(fontObj.dictText);
      if (descMatch) {
        const descObj = objects.get(Number.parseInt(descMatch[1], 10));
        if (descObj) {
          toUnicodeRefMatch = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(descObj.dictText);
        }
      }
    }
    if (!toUnicodeRefMatch) continue;

    const cmapId = Number.parseInt(toUnicodeRefMatch[1], 10);
    let parsed = cmapCache.get(cmapId);
    if (!parsed) {
      const cmapObj = objects.get(cmapId);
      if (!cmapObj?.streamData) continue;
      parsed = parseToUnicodeCMapStream(cmapObj.streamData.toString("latin1"));
      cmapCache.set(cmapId, parsed);
    }
    if (parsed.map.size > 0) {
      out.set(fontName, parsed);
    }
  }

  return out;
}

export function extractDocumentToUnicodeContext(pdfBytes: Uint8Array): PdfToUnicodeContext {
  const rawBuf = Buffer.from(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
  if (!rawBuf.includes("/ToUnicode")) {
    return {
      hasToUnicodeFonts: false,
      pageCount: 0,
      getPageFontCMaps: () => new Map(),
      getPageContentStream: () => null,
    };
  }

  const objects = parsePdfObjects(pdfBytes);
  const cmapCache = new Map<number, ParsedToUnicodeCMap>();
  const orderedPageIds: number[] = [];
  const inheritedResourcesByPageId = new Map<number, string>();

  // Walk /Catalog -> /Pages tree
  let rootPagesId: number | null = null;
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Catalog\b/.test(obj.dictText)) {
      const pagesMatch = /\/Pages\s+(\d+)\s+\d+\s+R/.exec(obj.dictText);
      if (pagesMatch) {
        rootPagesId = Number.parseInt(pagesMatch[1], 10);
        break;
      }
    }
  }

  const visited = new Set<number>();
  const walkPagesTree = (nodeId: number, inheritedRes: string) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const obj = objects.get(nodeId);
    if (!obj) return;

    const localResDict = extractBalancedDict(obj.dictText, /\/Resources\b/);
    const localResRef = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(obj.dictText);
    const effectiveRes = localResDict
      ? `<< ${localResDict} >>`
      : localResRef
        ? `${localResRef[1]} 0 R`
        : inheritedRes;

    const kidsMatch = /\/Kids\s*\[([\s\S]*?)\]/.exec(obj.dictText);
    if (kidsMatch && !/\/Type\s*\/Page\b(?!s)/.test(obj.dictText)) {
      const kidRefs = kidsMatch[1].matchAll(/(\d+)\s+\d+\s+R/g);
      for (const k of kidRefs) {
        walkPagesTree(Number.parseInt(k[1], 10), effectiveRes);
      }
      return;
    }

    if (/\/Type\s*\/Page\b(?!s)/.test(obj.dictText)) {
      orderedPageIds.push(nodeId);
      inheritedResourcesByPageId.set(nodeId, effectiveRes);
    }
  };

  if (rootPagesId !== null) {
    walkPagesTree(rootPagesId, "");
  }

  if (orderedPageIds.length === 0) {
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Page\b(?!s)/.test(obj.dictText)) {
        orderedPageIds.push(obj.id);
        const res = extractBalancedDict(obj.dictText, /\/Resources\b/);
        inheritedResourcesByPageId.set(obj.id, res ? `<< ${res} >>` : "");
      }
    }
  }

  const pageFontMaps = new Map<number, Map<string, ParsedToUnicodeCMap>>();
  let hasAnyToUnicode = false;

  for (let idx = 0; idx < orderedPageIds.length; idx++) {
    const pId = orderedPageIds[idx];
    const resStr = inheritedResourcesByPageId.get(pId) || "";
    const fontMap = collectFontCMapsFromResources(resStr, objects, cmapCache);
    if (fontMap.size > 0) {
      hasAnyToUnicode = true;
      pageFontMaps.set(idx + 1, fontMap);
    }
  }

  return {
    hasToUnicodeFonts: hasAnyToUnicode,
    pageCount: orderedPageIds.length,
    getPageFontCMaps: (pageNumber: number) => pageFontMaps.get(pageNumber) ?? new Map(),
    getPageContentStream: (pageNumber: number) => {
      const pId = orderedPageIds[pageNumber - 1];
      if (!pId) return null;
      const pObj = objects.get(pId);
      if (!pObj) return null;

      const arrMatch = /\/Contents\s*\[([\s\S]*?)\]/.exec(pObj.dictText);
      if (arrMatch) {
        const chunks: Buffer[] = [];
        for (const ref of arrMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
          const cObj = objects.get(Number.parseInt(ref[1], 10));
          if (cObj?.streamData) chunks.push(cObj.streamData, Buffer.from(" ", "latin1"));
        }
        return chunks.length ? Buffer.concat(chunks) : null;
      }

      const singleMatch = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(pObj.dictText);
      if (singleMatch) {
        const cObj = objects.get(Number.parseInt(singleMatch[1], 10));
        return cObj?.streamData ?? null;
      }
      return null;
    },
  };
}

type ContentToken =
  | { kind: "name"; value: string }
  | { kind: "num"; value: number }
  | { kind: "bytes"; value: Uint8Array }
  | { kind: "array"; value: ContentToken[] }
  | { kind: "op"; value: string };

function decodeHexBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, "");
  const even = clean.length % 2 === 0 ? clean : `${clean}0`;
  const out = new Uint8Array(even.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(even.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function tokenizeContentStream(buf: Buffer): ContentToken[] {
  const s = buf.toString("latin1");
  const tokens: ContentToken[] = [];
  const arrayStack: ContentToken[][] = [];
  let i = 0;

  const pushToken = (tok: ContentToken) => {
    if (arrayStack.length > 0) arrayStack[arrayStack.length - 1].push(tok);
    else tokens.push(tok);
  };

  while (i < s.length) {
    const ch = s[i];
    if (ch === "%") {
      while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      i++;
      let depth = 1;
      const bytes: number[] = [];
      while (i < s.length && depth > 0) {
        const c = s[i];
        if (c === "\\") {
          i++;
          if (i >= s.length) break;
          const esc = s[i];
          if (esc === "n") bytes.push(10);
          else if (esc === "r") bytes.push(13);
          else if (esc === "t") bytes.push(9);
          else if (esc === "b") bytes.push(8);
          else if (esc === "f") bytes.push(12);
          else if (esc === "\r") {
            if (s[i + 1] === "\n") i++;
          } else if (esc === "\n") {
            // line continuation
          } else if (esc >= "0" && esc <= "7") {
            let oct = esc;
            if (i + 1 < s.length && s[i + 1] >= "0" && s[i + 1] <= "7") oct += s[++i];
            if (i + 1 < s.length && s[i + 1] >= "0" && s[i + 1] <= "7") oct += s[++i];
            bytes.push(Number.parseInt(oct, 8) & 0xff);
          } else {
            bytes.push(esc.charCodeAt(0) & 0xff);
          }
          i++;
          continue;
        }
        if (c === "(") {
          depth++;
          bytes.push(c.charCodeAt(0));
          i++;
          continue;
        }
        if (c === ")") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
          bytes.push(c.charCodeAt(0));
          i++;
          continue;
        }
        bytes.push(c.charCodeAt(0) & 0xff);
        i++;
      }
      pushToken({ kind: "bytes", value: new Uint8Array(bytes) });
      continue;
    }
    if (ch === "<") {
      if (s[i + 1] === "<") {
        // skip inline dict << ... >>
        let d = 1;
        i += 2;
        while (i < s.length - 1 && d > 0) {
          if (s[i] === "<" && s[i + 1] === "<") {
            d++;
            i += 2;
          } else if (s[i] === ">" && s[i + 1] === ">") {
            d--;
            i += 2;
          } else {
            i++;
          }
        }
        continue;
      }
      const closeIdx = s.indexOf(">", i + 1);
      if (closeIdx < 0) break;
      const hex = s.slice(i + 1, closeIdx);
      pushToken({ kind: "bytes", value: decodeHexBytes(hex) });
      i = closeIdx + 1;
      continue;
    }
    if (ch === "[") {
      arrayStack.push([]);
      i++;
      continue;
    }
    if (ch === "]") {
      const arr = arrayStack.pop();
      if (arr) pushToken({ kind: "array", value: arr });
      i++;
      continue;
    }
    if (ch === "/") {
      i++;
      const start = i;
      while (i < s.length && !/[\s()<>[\]{}/%]/.test(s[i])) i++;
      pushToken({ kind: "name", value: s.slice(start, i) });
      continue;
    }

    const start = i;
    while (i < s.length && !/[\s()<>[\]{}/%]/.test(s[i])) i++;
    const word = s.slice(start, i);
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      pushToken({ kind: "num", value: Number(word) });
    } else if (word) {
      pushToken({ kind: "op", value: word });
    }
  }

  return tokens;
}

function decodeBytesWithCMap(bytes: Uint8Array, cmap: ParsedToUnicodeCMap): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    let matched = false;
    for (const byteLen of cmap.codeLengths) {
      if (i + byteLen > bytes.length) continue;
      let code = 0;
      for (let k = 0; k < byteLen; k++) {
        code = (code << 8) | bytes[i + k];
      }
      const mapped = cmap.map.get(code);
      if (mapped !== undefined) {
        out += mapped;
        i += byteLen;
        matched = true;
        break;
      }
    }
    if (!matched) {
      const b = bytes[i];
      if (b >= 0x20 && b <= 0x7e) {
        out += String.fromCharCode(b);
      }
      i += 1;
    }
  }
  return out;
}

function mulMatrix(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

/**
 * Recovers text spans encoded via custom /ToUnicode CMap fonts (including control/glyph codes
 * `<01>..` that pdfjs drops from getTextContent) without duplicating text pdfjs already extracted.
 */
export function recoverToUnicodeSpansForPage(params: {
  ctx: PdfToUnicodeContext;
  pageNumber: number;
  existingItems: Array<{ str?: unknown; transform?: number[]; width?: number; fontName?: string }>;
}): RecoveredPdfTextItem[] {
  const { ctx, pageNumber, existingItems } = params;
  if (!ctx.hasToUnicodeFonts) return [];

  const fontCMaps = ctx.getPageFontCMaps(pageNumber);
  if (fontCMaps.size === 0) return [];

  const contentBuf = ctx.getPageContentStream(pageNumber);
  if (!contentBuf || contentBuf.length === 0) return [];

  const tokens = tokenizeContentStream(contentBuf);
  const stack: number[][] = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let inText = false;
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let leading = 0;
  let currentFont = "";
  let currentFontSize = 12;

  const operands: ContentToken[] = [];
  const recovered: RecoveredPdfTextItem[] = [];

  const RTL_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

  const normalizeTokenText = (s: string): string =>
    s.normalize("NFC").replace(/\s+/g, " ").trim();

  const alreadyExtractedAtCoords = (
    x: number,
    y: number,
    estWidth: number,
    effSize: number,
    decodedText: string,
  ): boolean => {
    const normDecoded = normalizeTokenText(decodedText);
    const compactDecoded = normDecoded.replace(/\s+/g, "");
    if (!compactDecoded) return true;

    const tolY = Math.max(effSize * 0.5, 4);
    const tolX = Math.max(effSize * 0.75, 6);
    const recLeft = x;
    const recRight = x + Math.max(estWidth, effSize * 0.5);

    const overlapping: Array<{ x: number; right: number; text: string }> = [];
    for (const it of existingItems) {
      if (typeof it.str !== "string" || !it.str.trim()) continue;
      const iy = Number(it.transform?.[5] ?? 0);
      if (Math.abs(iy - y) > tolY) continue;
      const ix = Number(it.transform?.[4] ?? 0);
      const iw = Math.max(0, Number(it.width) || 0);
      const iRight = ix + Math.max(iw, effSize * 0.5);
      if (iRight + tolX >= recLeft && ix - tolX <= recRight) {
        const itNorm = normalizeTokenText(it.str);
        // Exact token match or tight overlapping span already containing this glyph run
        if (itNorm === normDecoded) return true;
        overlapping.push({ x: ix, right: iRight, text: it.str });
      }
    }
    if (overlapping.length === 0) return false;
    overlapping.sort((a, b) => a.x - b.x);
    const localCompact = overlapping
      .map((o) => normalizeTokenText(o.text))
      .join("")
      .replace(/\s+/g, "");
    return localCompact === compactDecoded || (compactDecoded.length >= 2 && localCompact.includes(compactDecoded));
  };

  const emitTextShow = (parts: Uint8Array[]) => {
    const cmap = fontCMaps.get(currentFont);
    if (!cmap) return;
    const decoded = parts.map((b) => decodeBytesWithCMap(b, cmap)).join("").trim();
    if (!decoded) return;

    const combined = mulMatrix(tm, ctm);
    const x = combined[4];
    const y = combined[5];
    const effSize =
      Math.max(4, Math.hypot(combined[0], combined[1]) * Math.abs(currentFontSize)) || 12;
    const estWidth = Math.max(effSize * 0.5, decoded.length * effSize * 0.48);

    if (alreadyExtractedAtCoords(x, y, estWidth, effSize, decoded)) return;

    const isRtlSpan = RTL_RE.test(decoded);
    recovered.push({
      str: decoded,
      transform: [effSize, 0, 0, effSize, x, y],
      width: estWidth,
      fontName: currentFont,
    });
    const scaleX = Math.max(1, Math.abs(ctm[0]));
    const advance = estWidth / scaleX;
    // Advance cursor left-to-right for LTR spans, right-to-left for RTL spans with positive horizontal scale
    const signedAdvance = isRtlSpan && tm[0] >= 0 ? -advance : advance;
    tm = mulMatrix([1, 0, 0, 1, signedAdvance, 0], tm);
  };

  for (const tok of tokens) {
    if (tok.kind !== "op") {
      operands.push(tok);
      continue;
    }

    const op = tok.value;
    if (op === "q") {
      stack.push([...ctm]);
    } else if (op === "Q") {
      ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    } else if (op === "cm" && operands.length >= 6) {
      const m = operands.slice(-6).map((o) => (o.kind === "num" ? o.value : 0));
      ctm = mulMatrix(m, ctm);
    } else if (op === "BT") {
      inText = true;
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (op === "ET") {
      inText = false;
    } else if (inText && op === "Tf" && operands.length >= 2) {
      const fontTok = operands[operands.length - 2];
      const sizeTok = operands[operands.length - 1];
      if (fontTok.kind === "name") currentFont = fontTok.value;
      if (sizeTok.kind === "num") currentFontSize = sizeTok.value || 12;
    } else if (inText && op === "Tm" && operands.length >= 6) {
      const m = operands.slice(-6).map((o) => (o.kind === "num" ? o.value : 0));
      tm = [...m];
      tlm = [...m];
    } else if (inText && (op === "Td" || op === "TD") && operands.length >= 2) {
      const tx = operands[operands.length - 2].kind === "num" ? (operands[operands.length - 2] as { kind: "num"; value: number }).value : 0;
      const ty = operands[operands.length - 1].kind === "num" ? (operands[operands.length - 1] as { kind: "num"; value: number }).value : 0;
      if (op === "TD") leading = -ty;
      tlm = mulMatrix([1, 0, 0, 1, tx, ty], tlm);
      tm = [...tlm];
    } else if (inText && op === "TL" && operands.length >= 1) {
      const tlTok = operands[operands.length - 1];
      if (tlTok.kind === "num") leading = tlTok.value;
    } else if (inText && op === "T*") {
      tlm = mulMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
    } else if (inText && op === "Tj" && operands.length >= 1) {
      const arg = operands[operands.length - 1];
      if (arg.kind === "bytes") emitTextShow([arg.value]);
    } else if (inText && op === "TJ" && operands.length >= 1) {
      const arg = operands[operands.length - 1];
      if (arg.kind === "array") {
        const parts: Uint8Array[] = [];
        for (const el of arg.value) {
          if (el.kind === "bytes") parts.push(el.value);
        }
        if (parts.length > 0) emitTextShow(parts);
      }
    } else if (inText && op === "'" && operands.length >= 1) {
      tlm = mulMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
      const arg = operands[operands.length - 1];
      if (arg.kind === "bytes") emitTextShow([arg.value]);
    } else if (inText && op === '"' && operands.length >= 3) {
      tlm = mulMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
      const arg = operands[operands.length - 1];
      if (arg.kind === "bytes") emitTextShow([arg.value]);
    }

    operands.length = 0;
  }

  return recovered;
}
