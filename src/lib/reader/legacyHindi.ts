/**
 * Legacy Non-Unicode Hindi Font Detector & Converter (KrutiDev-010 / DevLys / Chanakya).
 *
 * Older Hindi PDFs often encode Devanagari using ANSI/ASCII glyphs mapped to custom
 * fonts (KrutiDev, DevLys, Chanakya, Kundli, Shusha). Without conversion, pdf.js emits
 * ASCII strings (`dks`, `gS`, `esa`, `vkSj`) that pass normal Latin quality checks.
 *
 * Design rules:
 *  - ZERO false positives on English prose: require either explicit legacy Hindi font
 *    metadata OR unmistakable high-density KrutiDev multi-word statistical evidence.
 *  - Preserve original text in metadata/audit so uncertain conversions can fall back cleanly.
 */

import { devanagariLooksBroken } from "./quality";

export type LegacyHindiScheme = "krutidev" | "chanakya";

export interface LegacyHindiConversionResult {
  text: string;
  converted: boolean;
  scheme?: LegacyHindiScheme;
  confidence: number;
  originalText: string;
  reason?: string;
}

const LEGACY_KRUTIDEV_FONT_RE =
  /(?:^|[^a-z])(kruti\s*dev|krutidev|kruti\d*|devlys|devnagari[-_ ]?ansi|kundli|shusha|agra|akriti|aps[-_ ]?dv|priya|sarala)/i;
const LEGACY_CHANAKYA_FONT_RE = /(?:^|[^a-z])(chanakya|walkman[-_ ]?chanakya|chanakya\d*)/i;

/** Common English function words used to guard against false positives when font names are missing. */
const ENGLISH_PROSE_GUARD_RE =
  /\b(?:the|and|that|have|with|this|from|they|which|would|there|their|about|could|other|these|first|because|between|through|should|before|chapter|section)\b/gi;

/** Signature whole-word KrutiDev tokens (कि, के, को, का, की, में, है, हैं, से, पर, तो, नहीं, और, यह, वह). */
const KRUTIDEV_SIGNATURE_WORDS_RE =
  /(?:^|\s)(?:fd|ds|dks|dk|dh|esa|gS|gSa|ls|ij|rks|ugha|vkSj|tks|gks|;g|og|bl|ml|;k|Hkh|dj|gSA|Fkk|Fkh|Fks|fdlh|vius|ckn|fy,|djus|gq,|tk)(?=\s|$|[.,।A])/g;

/** Chanakya signature ASCII/Windows-1252 fragments. */
const CHANAKYA_SIGNATURE_RE =
  /(?:^|\s)(?:ç|à|è|é|ê|ë|î|ï|ñ|ò|ó|ô|õ|ö|÷|ø|ù|ú|û|ü|ý|þ|ÿ|Ã|Å|Æ|Ç|È|É|Ê|Î|Ï|Ñ|Ó|Ô|Õ|Ö|Ø|Ù|Ú|Û|Ü)/g;

export function detectLegacyHindiFontScheme(fontName?: string): LegacyHindiScheme | null {
  const f = (fontName || "").trim();
  if (!f) return null;
  if (LEGACY_CHANAKYA_FONT_RE.test(f)) return "chanakya";
  if (LEGACY_KRUTIDEV_FONT_RE.test(f)) return "krutidev";
  return null;
}

export function isLegacyHindiFontName(fontName?: string): boolean {
  return detectLegacyHindiFontScheme(fontName) !== null;
}

/**
 * Determine with strict false-positive protection whether an extracted string is
 * legacy ANSI/ASCII encoded Hindi rather than English/Latin text.
 */
export function detectLegacyHindiText(
  text: string,
  fontName?: string,
): { matched: boolean; scheme?: LegacyHindiScheme; confidence: number } {
  const trimmed = text.trim();
  if (!trimmed) return { matched: false, confidence: 0 };

  // Already Unicode Devanagari -> never re-decode.
  const devCount = (trimmed.match(/[\u0900-\u097F]/g) ?? []).length;
  if (devCount > trimmed.length * 0.2) {
    return { matched: false, confidence: 0 };
  }

  const fontScheme = detectLegacyHindiFontScheme(fontName);
  const latinChars = (trimmed.match(/[A-Za-z]/g) ?? []).length;
  if (fontScheme && latinChars >= 2) {
    return { matched: true, scheme: fontScheme, confidence: 0.96 };
  }

  // Without font metadata, refuse to guess on short tokens or English prose.
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 3 || trimmed.length < 12) {
    return { matched: false, confidence: 0 };
  }

  const englishMatches = (trimmed.match(ENGLISH_PROSE_GUARD_RE) ?? []).length;
  if (englishMatches >= 2 || (words.length <= 6 && englishMatches >= 1)) {
    return { matched: false, confidence: 0 };
  }

  const kdHits = (trimmed.match(KRUTIDEV_SIGNATURE_WORDS_RE) ?? []).length;
  // Additional strong KrutiDev internal signs: ;k, vk, gS, dks, esa, ~, \, ', Z at end of word, A sentence terminator
  const hasKrutiDevSyntax =
    /\b[a-z]{1,6}(?:gS|gSa|dks|esa|fd|vkSj|ugha|rks)\b/.test(trimmed) ||
    /[a-z]'[a-zA-Z]/.test(trimmed) ||
    /[A-Za-z]A(?:\s|$)/.test(trimmed);

  if (kdHits >= 2 && hasKrutiDevSyntax && englishMatches === 0) {
    const density = kdHits / Math.max(1, words.length);
    return {
      matched: true,
      scheme: "krutidev",
      confidence: Math.min(0.95, 0.68 + density * 0.4),
    };
  }

  const chHits = (trimmed.match(CHANAKYA_SIGNATURE_RE) ?? []).length;
  if (chHits >= 3 && englishMatches === 0 && !/[ÃÂ][\u0080-\u00BF]/.test(trimmed)) {
    return { matched: true, scheme: "chanakya", confidence: 0.72 };
  }

  return { matched: false, confidence: 0 };
}

// Temporary internal sentinels for pre-consonant 'ि' (f) and post-cluster reph 'र्' (Z) reordering
const PRE_I_SENTINEL = "\uE901";
const REPH_SENTINEL = "\uE902";

/**
 * Ordered KrutiDev-010 -> Unicode Devanagari replacement pairs (longest sequences first).
 * Covers vowels, matras, full consonants, half-forms, nukta letters, common conjuncts,
 * Devanagari digits, and purna viram (`A` -> `।`).
 */
const KRUTIDEV_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  // 4+ char composite sequences & conjuncts
  ["Qa", "फ़ं"],
  ["fz", "्रि"],
  ["~", "्"],
  ["vkS", "औ"],
  ["vks", "ओ"],
  ["vk", "आ"],
  ["bZ", "ई"],
  ["b'", "ईं"],
  ["mQ", "ऊ"],
  ["Å", "ऊ"],
  [",s", "ऐ"],
  ["\"k", "ष"],
  ["\"", "ष्"],
  ["'k", "श"],
  ["'", "श्"],
  ["Q+", "फ़"],
  ["d+", "क़"],
  ["[k+", "ख़"],
  ["x+", "ग़"],
  ["t+", "ज़"],
  ["M+", "ड़"],
  ["<+", "ढ़"],
  [".k", "ण"],
  ["kS", "ौ"],
  ["ks", "ो"],
  ["kk", "ा"],
  ["D+", "क़्"],
  ["T+", "ज़्"],

  // Full/special conjuncts
  ["{k", "क्ष"],
  ["{", "क्ष्"],
  ["=", "त्र"],
  ["«", "त्र्"],
  ["K", "ज्ञ"],
  ["J", "श्र"],
  ["Ø", "क्र"],
  ["iz", "प्र"],
  ["nz", "द्र"],
  ["æ", "द्र"],
  ["Ùk", "त्त"],
  ["Ù", "त्त्"],
  ["Dr", "क्त"],
  ["ä", "क्त"],
  ["|k", "द्य"],
  ["|", "द्य्"],
  ["Í", "ट्ट"],
  ["Î", "ट्ठ"],
  ["Ï", "ड्ड"],
  ["Ð", "ढ्ढ"],
  ["Ò", "द्ब"],
  ["Ó", "द्भ"],
  ["Ô", "द्म"],
  ["Ö", "द्व"],
  ["Ük", "श्व"],
  ["Ü", "श्व्"],
  ["g~", "ह्"],
  ["gk", "हा"],

  // Half + k -> full consonant pairs (uppercase half-forms only; lowercase consonants + k mean full consonant + ा!)
  ["[k", "ख"],
  ["Xk", "ग"],
  ["?k", "घ"],
  ["Pk", "च"],
  ["Tk", "ज"],
  ["÷", "झ"],
  ["Hk", "भ"],
  ["Yk", "ल"],
  ["Ok", "व"],
  ["Fk", "थ"],
  ["/k", "ध"],
  ["Ek", "म"],
  ["Ck", "ब"],
  ["Ik", "प"],
  ["Rk", "त"],
  ["Uk", "न"],
  ["Dk", "क"],

  // Remaining half-consonants (terminal Virama form)
  ["[", "ख्"],
  ["X", "ग्"],
  ["x", "ग"],
  ["?", "घ्"],
  ["P", "च्"],
  ["p", "च"],
  ["T", "ज्"],
  ["t", "ज"],
  ["H", "भ्"],
  ["h", "ी"],
  ["Y", "ल्"],
  ["y", "ल"],
  ["O", "व्"],
  ["o", "व"],
  ["L", "स्"],
  ["l", "स"],
  ["F", "थ्"],
  ["/", "ध्"],
  ["E", "म्"],
  ["e", "म"],
  ["C", "ब्"],
  ["c", "ब"],
  ["R", "त्"],
  ["r", "त"],
  ["U", "न्"],
  ["u", "न"],
  ["I", "प्"],
  ["i", "प"],
  ["D", "क्"],
  ["d", "क"],

  // Independent vowels
  ["v", "अ"],
  ["b", "इ"],
  ["m", "उ"],
  ["_", "ऋ"],
  [",", "ए"],

  // Full consonants (single char)
  ["³", "ङ"],
  ["N", "छ"],
  ["n", "द"],
  ["M", "ड"],
  ["<", "ढ"],
  [">", "ढ"],
  ["V", "ट"],
  ["B", "ठ"],
  ["Q", "फ"],
  ["G", "घ"],
  ["g", "ह"],
  ["j", "र"],
  ["k", "ा"],
  [";", "य"],
  [":", "ः"],
  ["§", "ह्ण"],
  ["¨", "ह्य"],
  ["©", "ह्र"],

  // Matras & diacritics & sentinels
  ["f", PRE_I_SENTINEL],
  ["Z", REPH_SENTINEL],
  ["w", "ू"],
  ["q", "ु"],
  ["s", "े"],
  ["S", "ै"],
  ["`", "ृ"],
  ["W", "ॅ"],
  ["a", "ं"],
  ["¡", "ँ"],
  ["%", "ः"],

  // Punctuation / numerals in KrutiDev
  ["A", "।"],
  ["-", "-"],
  ["\\", "?"],
  ["&", "-"],
  ["^", "‘"],
  ["*", "’"],
];

/** Subset of common Chanakya diacritic/character normalizations (when font is Chanakya). */
const CHANAKYA_CHAR_MAP: ReadonlyArray<readonly [string, string]> = [
  ["¤", "अ"],
  ["¥", "आ"],
  ["¦", "इ"],
  ["§", "ई"],
  ["¨", "उ"],
  ["©", "ऊ"],
  ["ª", "ए"],
  ["«", "ऐ"],
  ["¬", "ओ"],
  ["­", "औ"],
  ["°", "क"],
  ["±", "ख"],
  ["²", "ग"],
  ["³", "घ"],
  ["µ", "च"],
  ["¶", "छ"],
  ["·", "ज"],
  ["¸", "झ"],
  ["»", "ट"],
  ["¼", "ठ"],
  ["½", "ड"],
  ["¾", "ढ"],
  ["¿", "ण"],
  ["À", "त"],
  ["Á", "थ"],
  ["Â", "द"],
  ["Ã", "ध"],
  ["Ä", "न"],
  ["Å", "प"],
  ["Æ", "फ"],
  ["Ç", "ब"],
  ["È", "भ"],
  ["É", "म"],
  ["Ê", "य"],
  ["Ë", "र"],
  ["Ì", "ल"],
  ["Í", "व"],
  ["Î", "श"],
  ["Ï", "ष"],
  ["Ð", "स"],
  ["Ñ", "ह"],
  ["Ò", "क्ष"],
  ["Ó", "त्र"],
  ["Ô", "ज्ञ"],
  ["æ", "ा"],
  ["ç", PRE_I_SENTINEL],
  ["è", "ी"],
  ["é", "ु"],
  ["ê", "ू"],
  ["ë", "े"],
  ["ì", "ै"],
  ["í", "ो"],
  ["î", "ौ"],
  ["ï", "ं"],
  ["ð", "ँ"],
  ["ñ", "ः"],
  ["ò", "ृ"],
  ["ô", "्"],
  ["|", "।"],
];

const UNSAFE_KRUTIDEV_SYMBOLS = new Set(["%", "\\", "&", "^", "*", "="]);

function shouldPreserveAsciiSymbol(input: string, index: number, ch: string): boolean {
  const prev = index > 0 ? input[index - 1] : "";
  const next = index + 1 < input.length ? input[index + 1] : "";
  const prevNonSpace = input.slice(0, index).match(/(\S)\s*$/)?.[1] ?? "";
  const nextNonSpace = input.slice(index + 1).match(/^\s*(\S)/)?.[1] ?? "";

  if (ch === "%") {
    return /\d/.test(prev) || /\d/.test(prevNonSpace);
  }
  if (ch === "=") {
    return /\d/.test(prevNonSpace) || /\d/.test(nextNonSpace);
  }
  if (ch === "*") {
    return /\d/.test(prevNonSpace) && /\d/.test(nextNonSpace);
  }
  if (ch === "&") {
    return (/\d/.test(prevNonSpace) && /\d/.test(nextNonSpace)) || (/^[A-Z]$/.test(prev) && /^[A-Z]$/.test(next));
  }
  if (ch === "\\") {
    return /[A-Za-z0-9]:/.test(input.slice(Math.max(0, index - 2), index));
  }
  if (ch === "^") {
    return /\d/.test(prevNonSpace) && /\d/.test(nextNonSpace);
  }
  return false;
}

function applyOrderedTable(
  input: string,
  table: ReadonlyArray<readonly [string, string]>,
  options?: { guardAsciiSymbols?: boolean },
): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    if (
      options?.guardAsciiSymbols &&
      UNSAFE_KRUTIDEV_SYMBOLS.has(input[i]) &&
      shouldPreserveAsciiSymbol(input, i, input[i])
    ) {
      out += input[i];
      i += 1;
      continue;
    }
    let matched = false;
    for (const [src, dst] of table) {
      if (src.length === 0) continue;
      if (input.startsWith(src, i)) {
        out += dst;
        i += src.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out += input[i];
      i += 1;
    }
  }
  return out;
}

const CONS_RE = /[\u0915-\u0939\u0958-\u095F]/;
function isVowelOrMarkChar(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (
    (c >= 0x0901 && c <= 0x0914) ||
    c === 0x093c ||
    (c >= 0x093e && c <= 0x094d) ||
    (c >= 0x0951 && c <= 0x0957)
  );
}

/**
 * Reorder KrutiDev pre-base `f` (ि) past its consonant/conjunct cluster `[C (\u093C)? (\u094D C (\u093C)?)*]`
 * and move trailing `Z` (र् reph) before the immediately preceding syllable cluster.
 */
function reorderDevanagariSentinels(raw: string): string {
  // 1) Strip space accidentally left inside `f ` + consonant
  const text = raw.replace(new RegExp(`${PRE_I_SENTINEL}\\s+`, "g"), PRE_I_SENTINEL);

  // 2) Move PRE_I_SENTINEL after the consonant + nukta + halant conjunct cluster
  let pass1 = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === PRE_I_SENTINEL) {
      let j = i + 1;
      if (j < text.length && CONS_RE.test(text[j])) {
        j++;
        if (text[j] === "\u093C") j++; // nukta
        while (j + 1 < text.length && text[j] === "\u094D" && CONS_RE.test(text[j + 1])) {
          j += 2;
          if (text[j] === "\u093C") j++;
        }
        pass1 += text.slice(i + 1, j) + "\u093F";
        i = j;
        continue;
      }
      pass1 += "\u093F";
      i++;
    } else {
      pass1 += text[i];
      i++;
    }
  }

  // 3) Move REPH_SENTINEL before its host syllable (skipping matras, anusvara, consonant clusters)
  const chars = Array.from(pass1);
  for (let idx = 0; idx < chars.length; idx++) {
    if (chars[idx] !== REPH_SENTINEL) continue;
    let insertAt = idx;
    // Walk backwards past trailing vowel signs/marks to find cluster base consonant
    while (insertAt > 0 && isVowelOrMarkChar(chars[insertAt - 1])) {
      insertAt--;
    }
    if (insertAt > 0 && CONS_RE.test(chars[insertAt - 1])) {
      insertAt--;
      while (insertAt >= 2 && chars[insertAt - 1] === "\u094D" && CONS_RE.test(chars[insertAt - 2])) {
        insertAt -= 2;
      }
    }
    chars.splice(idx, 1);
    chars.splice(insertAt, 0, "र", "\u094D");
    idx++; // adjusted for 2 inserted chars - 1 removed
  }

  let out = chars.join("");
  // Clean composite vowel combinations produced by half/vowel concatenation
  out = out
    .replace(/अाै/g, "औ")
    .replace(/अाे/g, "ओ")
    .replace(/आै/g, "औ")
    .replace(/आे/g, "ओ")
    .replace(/अा/g, "आ")
    .replace(/एे/g, "ऐ")
    .replace(/इर्/g, "ई")
    .replace(/उ्/g, "ऊ")
    .replace(/र्\u094D+/g, "र्")
    .replace(/\u094D\s+/g, "\u094D");
  return out;
}

function isAlreadyUnicodeDevanagari(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  const devCount = (trimmed.match(/[\u0900-\u097F]/g) ?? []).length;
  return devCount > trimmed.length * 0.2;
}

export function convertKrutiDevToUnicode(input: string): string {
  if (!input) return "";
  if (isAlreadyUnicodeDevanagari(input)) return input.normalize("NFC");
  const mapped = applyOrderedTable(input, KRUTIDEV_REPLACEMENTS, { guardAsciiSymbols: true });
  return reorderDevanagariSentinels(mapped).normalize("NFC");
}

export function convertChanakyaToUnicode(input: string): string {
  if (!input) return "";
  if (isAlreadyUnicodeDevanagari(input)) return input.normalize("NFC");
  const mapped = applyOrderedTable(input, CHANAKYA_CHAR_MAP);
  return reorderDevanagariSentinels(mapped).normalize("NFC");
}

/**
 * Safely convert legacy Hindi string only when detection meets confidence thresholds AND
 * resulting Unicode passes Devanagari matra/validity checks.
 * Returns original text unmodified when confidence or validity checks fail.
 */
export function maybeConvertLegacyHindi(
  input: string,
  fontName?: string,
): LegacyHindiConversionResult {
  const detection = detectLegacyHindiText(input, fontName);
  if (!detection.matched || !detection.scheme) {
    return {
      text: input,
      converted: false,
      confidence: 1,
      originalText: input,
    };
  }

  const converted =
    detection.scheme === "chanakya"
      ? convertChanakyaToUnicode(input)
      : convertKrutiDevToUnicode(input);

  const devCount = (converted.match(/[\u0900-\u097F]/g) ?? []).length;
  const leftoverLatin = (converted.match(/[A-Za-z]/g) ?? []).length;
  const validDevanagari =
    devCount >= 2 &&
    !devanagariLooksBroken(converted) &&
    leftoverLatin <= converted.length * 0.35;

  if (!validDevanagari) {
    return {
      text: input,
      converted: false,
      scheme: detection.scheme,
      confidence: Math.min(0.45, detection.confidence),
      originalText: input,
      reason: "Legacy Hindi font detected, but Unicode conversion failed verification; original text preserved.",
    };
  }

  return {
    text: converted,
    converted: true,
    scheme: detection.scheme,
    confidence: Number(Math.min(0.95, detection.confidence).toFixed(3)),
    originalText: input,
  };
}
