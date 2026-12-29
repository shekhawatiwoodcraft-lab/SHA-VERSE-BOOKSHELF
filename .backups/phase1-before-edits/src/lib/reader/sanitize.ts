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

/** Common PDF Symbol/Wingdings PUA bullet & operator glyphs -> standard Unicode equivalents. */
export const PUA_SYMBOL_MAP: Record<string, string> = {
  "\uF020": " ",
  "\uF02D": "-",
  "\uF076": "❖",
  "\uF0A7": "▪",
  "\uF0A8": "¨",
  "\uF0B0": "°",
  "\uF0B1": "±",
  "\uF0B4": "×",
  "\uF0B7": "•",
  "\uF0D8": "▸",
  "\uF0E0": "→",
  "\uF0FC": "✓",
  "\uF0FE": "☑",
  "\uE000": " ",
};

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

/** Map recognized Wingdings/Symbol PUA glyphs (e.g. bullets) to real Unicode characters. */
export function mapKnownPuaGlyphs(input: string): {
  text: string;
  mappedCount: number;
  unmappedCount: number;
} {
  if (!input || !PRIVATE_USE.test(input)) {
    return { text: input, mappedCount: 0, unmappedCount: 0 };
  }
  PRIVATE_USE.lastIndex = 0;
  let mappedCount = 0;
  let unmappedCount = 0;
  const text = input.replace(PRIVATE_USE, (ch) => {
    const replacement = PUA_SYMBOL_MAP[ch];
    if (replacement !== undefined) {
      mappedCount += 1;
      return replacement;
    }
    unmappedCount += 1;
    return ch;
  });
  return { text, mappedCount, unmappedCount };
}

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

/** Fix visual-order Indic pre-base i-matras (`ि`, Bengali `ি`, Gurmukhi `ਿ`, Gujarati `િ`) placed before a consonant cluster. */
export function repairVisualOrderDevanagari(input: string): string {
  if (!input || !/[\u093F\u09BF\u0A3F\u0ABF]/.test(input)) return input;
  let out = input.replace(
    /(^|[\s(["'“‘\-।॥,;:.!?])\u093F([\u0915-\u0939\u0958-\u095F](?:\u094D[\u0915-\u0939\u0958-\u095F])*)/g,
    "$1$2\u093F",
  );
  out = out.replace(
    /(^|[\s(["'“‘\-।॥,;:.!?])\u09BF([\u0995-\u09B9\u09DC-\u09DF](?:\u09CD[\u0995-\u09B9\u09DC-\u09DF])*)/g,
    "$1$2\u09BF",
  );
  out = out.replace(
    /(^|[\s(["'“‘\-।॥,;:.!?])\u0A3F([\u0A15-\u0A39\u0A59-\u0A5E](?:\u0A4D[\u0A15-\u0A39\u0A59-\u0A5E])*)/g,
    "$1$2\u0A3F",
  );
  out = out.replace(
    /(^|[\s(["'“‘\-।॥,;:.!?])\u0ABF([\u0A95-\u0AB9](?:\u0ACD[\u0A95-\u0AB9])*)/g,
    "$1$2\u0ABF",
  );
  return out;
}

/** Normalize isolated/contextual Arabic & Urdu Presentation Forms back to canonical joining letters. */
function normalizeArabicPresentationForms(input: string): string {
  if (!/[\uFB50-\uFDFC\uFE70-\uFEFC]/.test(input)) return input;
  return input.replace(/[\uFB50-\uFDFC\uFE70-\uFEFC]/g, (ch) => {
    try {
      const normalized = ch.normalize("NFKC");
      // Preserve single/multi-letter Arabic forms while skipping non-Arabic decomposition surprises
      return /[\u0600-\u06FF\u0750-\u077F\s]/.test(normalized) ? normalized : ch;
    } catch {
      return ch;
    }
  });
}

/** Normalize an extracted string while optionally preserving single leading/trailing spaces (for inline runs). */
export function normalizeReaderTextCore(
  input: string,
  options?: { trimEdges?: boolean },
): {
  text: string;
  puaMapped: number;
  puaUnmapped: number;
} {
  if (!input) return { text: "", puaMapped: 0, puaUnmapped: 0 };
  const trimEdges = options?.trimEdges !== false;
  let text = repairMojibake(input);
  text = stripControlChars(text).replace(INVISIBLE, "");
  const puaRes = mapKnownPuaGlyphs(text);
  text = puaRes.text.replace(PRIVATE_USE, "");
  text = text.replace(/[\uFB00-\uFB06]/g, (m) => LIGATURES[m] ?? m);
  text = normalizeArabicPresentationForms(text);
  text = repairVisualOrderDevanagari(text);
  try {
    text = text.normalize("NFC");
  } catch {
    /* ignore */
  }
  text = text.replace(/[ \t\u00A0]{2,}/g, " ");
  if (trimEdges) {
    text = text.trim();
  }
  return {
    text,
    puaMapped: puaRes.mappedCount,
    puaUnmapped: puaRes.unmappedCount,
  };
}

/** Normalise a single extracted string for display. */
export function normalizeReaderText(input: string): string {
  return normalizeReaderTextCore(input, { trimEdges: true }).text;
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
 * Truncated suffixes that NEVER stand alone as real English words, allowing safe repair
 * of small-caps `"A PPENDIX"`, `"I NTRODUCTION"`, `"A BSTRACT"` without merging `"A FRIEND"` or `"I AM"`.
 */
const SMALL_CAPS_AI_SUFFIX_RE =
  /\b([AI])\s+(PPENDI(?:X|CES)|BSTRACT|CKNOWLEDG(?:E?MENTS?)|DDENDUM|LLUSTRATIONS?|NFORMATION|NTRODUCTION|NDEX|NTERLUDE|NDWORD|DVERTISEMENT|FTERWORD|UTHORIZATION)\b/g;

/**
 * Repair small-caps titles that PDFs emit as separated glyphs
 * (`F OREWORD`, `J ERROLD`, `C ONGRESS`, `A PPENDIX`, `I NTRODUCTION`) so they read as real words.
 * Applied only to fully upper-case lines, and preserves real initials (`U S ARMY`,
 * `A JOURNEY`, `A FRIEND`, `I AM`).
 */
export function repairSmallCaps(line: string): string {
  const text = line.trim();
  if (!text || text.length > 140) return line;
  if (/[a-z]/.test(text)) return line;
  let repaired = text.replace(SMALL_CAPS_AI_SUFFIX_RE, "$1$2");
  if (/(?<!\b[B-HJ-Z]\s)\b[B-HJ-Z]\s+[A-Z]{2,}/.test(repaired)) {
    repaired = repaired.replace(/(?<!\b[B-HJ-Z]\s)\b([B-HJ-Z])\s+([A-Z]{2,})/g, "$1$2");
  }
  return repaired;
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
