/**
 * Reader text sanitisation (Bookshelf Reader only).
 *
 * Two jobs:
 *  1. Make every extracted string valid, normalised Unicode so Hindi, Urdu,
 *     Arabic, CJK and Latin all render correctly (UTF-8 mojibake repair + NFC).
 *  2. Detect PDF/EPUB internal metadata that leaked into the text layer so the
 *     reader never shows it as readable content.
 */

function stripControlChars(input: string): string {
  let out = "";
  let changed = false;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (
      code <= 0x08 ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      out += " ";
      changed = true;
    } else {
      out += input[i];
    }
  }
  return changed ? out : input;
}
/** Zero-width + BOM noise (keep ZWJ/ZWNJ — they are meaningful in Indic/Arabic). */
const INVISIBLE = /[\uFEFF\u00AD\u2060]/g;
const PRIVATE_USE = /[\uE000-\uF8FF]/g;
const LIGATURES: Record<string, string> = {
  "\uFB00": "ff",
  "\uFB01": "fi",
  "\uFB02": "fl",
  "\uFB03": "ffi",
  "\uFB04": "ffl",
  "\uFB05": "st",
  "\uFB06": "st",
};

const MOJIBAKE = /[ÃÂÐÑà][\u0080-\u00BF]|â€|Ã¢â‚¬/;

/** Repair text that was UTF-8 bytes wrongly decoded as latin-1. */
function repairMojibake(input: string): string {
  if (!MOJIBAKE.test(input)) return input;
  try {
    const bytes = new Uint8Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const code = input.charCodeAt(i);
      if (code > 0xff) return input; // not a latin-1 round trip
      bytes[i] = code;
    }
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    // Only accept the repair when it removed the replacement noise.
    if (decoded.includes("\uFFFD")) return input;
    return decoded;
  } catch {
    return input;
  }
}

/** Normalise a single extracted string for display. */
export function normalizeReaderText(input: string): string {
  if (!input) return "";
  let text = repairMojibake(input);
  text = stripControlChars(text).replace(INVISIBLE, "").replace(PRIVATE_USE, "");
  text = text.replace(/[\uFB00-\uFB06]/g, (m) => LIGATURES[m] ?? m);
  try {
    text = text.normalize("NFC");
  } catch {
    /* ignore */
  }
  // Collapse runs of spaces/tabs but keep intentional single spaces.
  return text.replace(/[ \t\u00A0]{2,}/g, " ").trim();
}

/**
 * Detect mathematical expressions/equations so symbol-dense math content is never
 * misclassified as PDF metadata or noise.
 */
export function hasMathEquationSyntax(rawText: string): boolean {
  const text = rawText.trim();
  if (!text) return false;
  if (/[≈≠≤≥∑∫∏√±×÷∂∇∞∈∉⊂⊆∪∩∀∃⇒⇔]/.test(text)) return true;

  // Reject OCR glyph soup dense with pipes/backslashes/semicolon noise or mixed non-math Indic/RTL scripts.
  const ocrNoiseCount = text.match(/[|\\;]/g)?.length ?? 0;
  if (ocrNoiseCount >= 2 || text.length > 160 || /[\u0900-\u097F\u0600-\u06FF]/.test(text)) return false;

  const hasMathFunc = /\b(?:sin|cos|tan|cot|sec|csc|log|ln|exp|lim|max|min|sqrt|det)\s*\(/i.test(text);
  if (hasMathFunc) return true;

  const hasEqualsWithMath =
    /(?:^|\s)[A-Za-z0-9()_^]+\s*=\s*[A-Za-z0-9()+\-*/^_.\s]+$/.test(text) &&
    (/[+\-*/^_\d()]/.test(text) || /^[A-Za-z0-9]+\s*=\s*[A-Za-z0-9]+$/.test(text));
  const hasAlgebraic = /(?:[A-Za-z0-9)\]}]\s*[+\-*/^]\s*[A-Za-z0-9([{])/.test(text) && /[\d^_=]/.test(text);
  return hasEqualsWithMath || hasAlgebraic;
}

/**
 * Repair small-caps titles that PDFs emit as separated glyphs
 * (`F OREWORD`, `J ERROLD`, `C ONGRESS`) so they read as real words.
 * Applied only to fully upper-case lines, and preserves real initials (`U S ARMY`,
 * `A JOURNEY`, `I AM`).
 */
export function repairSmallCaps(line: string): string {
  const text = line.trim();
  if (!text || text.length > 140) return line;
  if (/[a-z]/.test(text)) return line;
  if (!/(?<!\b[B-HJ-Z]\s)\b[B-HJ-Z]\s+[A-Z]{2,}/.test(text)) return line;
  return text.replace(/(?<!\b[B-HJ-Z]\s)\b([B-HJ-Z])\s+([A-Z]{2,})/g, "$1$2");
}

const METADATA_PATTERNS: RegExp[] = [
  /^%%?(PDF|EOF)/i,
  /^\d+\s+\d+\s+obj\b/,
  /^(endobj|endstream|stream|xref|trailer|startxref)\b/i,
  /^<<.*>>$/s,
  /^\/(Type|Font|FontDescriptor|Filter|Length|Contents|MediaBox|Producer|Creator|ModDate|CreationDate|Metadata|Linearized|Encrypt)\b/i,
  /<\?xpacket\b/i,
  /<x:xmpmeta|rdf:RDF|xmlns:(dc|pdf|xmp)\b/i,
  /^D:\d{8,14}[Z+\-']?/,
  /^(Producer|Creator|CreationDate|ModDate|Trapped|PTEX\.\w+)\s*[:(]/i,
  /^\(?Adobe (Identity|PDF Library|InDesign|Acrobat)/i,
  /^(Microsoft® Word|Acrobat Distiller|Ghostscript|LaTeX with|pdfTeX-)/i,
  /^\s*\/[A-Za-z]+\s+\d+\s+\d+\s+R\b/,
];

/** True when a text block is document metadata rather than readable content. */
export function isHiddenMetadata(rawText: string): boolean {
  const text = rawText.trim();
  if (!text) return true;
  if (METADATA_PATTERNS.some((re) => re.test(text))) return true;

  // Never discard genuine mathematical formulas or expressions.
  if (hasMathEquationSyntax(text)) return false;

  // Long unbroken token soup (hex/base64 stream residue) with no spaces.
  if (text.length > 40 && !/\s/.test(text) && /^[A-Za-z0-9+/=<>]+$/.test(text)) return true;

  // Mostly-symbol noise with almost no letters or digits in any script.
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  if (text.length > 12 && letters / text.length < 0.25) return true;

  return false;
}
