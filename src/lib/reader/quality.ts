/**
 * Reader text-quality analysis (Bookshelf Reader only).
 *
 * This module is the brain of the adaptive rendering pipeline. Before any text
 * is shown to a reader we ask three questions:
 *
 *   1. Is the glyph mapping of this PDF trustworthy? (broken CID fonts produce
 *      private-use / replacement characters — typical for Hindi & Urdu PDFs)
 *   2. Does this line look like real prose, or like OCR / glyph soup?
 *   3. Is this line actual book content, or publisher / Gutenberg boilerplate?
 *
 * When a page fails (1) or mostly fails (2) the extractor stops trying to
 * reflow it and renders the original page as an image instead — exactly what
 * Google Play Books does for scanned / non-embedded-font books.
 */

import { hasMathEquationSyntax, mapKnownPuaGlyphs } from "./sanitize";

/** Characters that indicate a broken font-to-Unicode mapping. */
const DAMAGED_GLYPH_RE = /[\uFFFD\uE000-\uF8FF]/g;
/**
 * Rare script blocks frequently emitted by broken Hindi/Indic PDF ToUnicode CMaps
 * (e.g. iText subset fonts assigning Devanagari ligatures to Balinese/Ol Chiki/Vedic Ext).
 */
const CORRUPT_CMAP_MIX_RE = /[\u1B00-\u1CFF]/g;
/** A dotted circle means a combining mark lost its base character. */
const ORPHAN_MARK_RE = /[\u25CC]/g;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const DEVANAGARI_MARK_RE = /[\u093E-\u094D\u0962\u0963]/g;
const LATIN_WORD_RE = /[A-Za-zÀ-ÿ]+/g;
const ROMAN_NUMERAL_RE = /^(?:M{0,3})(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/i;
const MATH_VAR_RE = /^(?:dx|dy|dz|dt|sin|cos|tan|cot|sec|csc|log|ln|lim|max|min|mod|abs|det|deg|rad|kg|km|cm|mm|mg|ml|hz|ms|us|ns|[a-zA-Z])$/i;

/** Recognized acronyms, initialisms, and vowelless technical tokens that are valid prose. */
const UPPER_ACRONYMS_RE =
  /^(?:NASA|ISRO|NATO|UNESCO|WHO|IEEE|ACM|ISO|ANSI|NIST|OSHA|MIT|UCLA|IBM|BBC|CNN|USA|UK|UAE|EU|UN|US|AI|ML|DL|NLP|LLM|RAG|AR|VR|UI|UX|OS|IO|DB|ID|IP|QA|QC|PM|AM|BC|AD|CE|BCE|IT|HR|PR|TV|CD|DVD|CEO|CFO|CTO|COO|HTTP|HTTPS|HTML|XHTML|XML|JSON|YAML|TOML|GRPC|REST|SOAP|CORS|CSRF|JWT|SQL|NOSQL|CTRL|ALT|ESC|FN|TAB|SYNC|ASYNC|UUID|GUID|URL|URI|API|SDK|CLI|GUI|DOM|CSS|SCSS|LESS|PDF|EPUB|OCR|UTF|ASCII|CMOS|BIOS|UEFI|CPU|GPU|TPU|VRAM|RAM|ROM|SSD|HDD|USB|HDMI|WIFI|LTE|GSM|GPS|RGB|RGBA|CMYK|JPEG|PNG|WEBP|SVG|MPEG|CRUD|ACID|OOP|MVP|GDPR|HIPAA|PCI|SSL|TLS|SSH|FTP|SFTP|SMTP|IMAP|DNS|DHCP|TCP|UDP|MBPS|KBPS|GBPS|HTML5|CSS3|XSLT|JSX|TSX|WASM|NPM|YARN|PNPM|GIT|AWS|GCP|S3|EC2|IAM|K8S)$/;
const TECH_PROSE_WORDS_RE =
  /^(?:Ctrl|Alt|Esc|Tab|Sync|Async|Http|Https|Html|Json|Sql|Pdf|Epub|eBook|iOS|iPad|iPod|iMac|eBay|dBm|kHz|mAh|mEq|pKa|pH|mRNA|tRNA|gRPC|macOS|nth|myth|rhythm|gym|fly|try|cry|sky|spy|shy|dry|wry|pry|buy|guy|why|by)$/i;
const PLURAL_ACRONYM_RE = /^(?:PDFs|URLs|APIs|IDs|CEOs|CFOs|CTOs|NGOs|UFOs|GPs|TVs|CDs|DVDs|PCs|VIPs|PhDs|MDs|MAs|BAs|DJ|DJs|OKs)$/;
const VALID_SHORT_LOWER_OR_TITLE = new Set([
  "a", "i", "o", "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is", "it",
  "me", "my", "no", "of", "on", "or", "so", "to", "up", "us", "we", "am", "hi", "ok", "oh",
  "ah", "ha", "vs", "mr", "ms", "dr", "st", "pm", "am",
]);
const OCR_HALLUCINATION_SYMBOLS_RE = /[©®™€£¥¢«»¬¦§†‡]/;

function isKnownTechOrAcronymToken(word: string): boolean {
  if (!word) return false;
  return UPPER_ACRONYMS_RE.test(word) || TECH_PROSE_WORDS_RE.test(word) || PLURAL_ACRONYM_RE.test(word);
}

function isValidShortLatinWord(rawAlpha: string): boolean {
  if (!rawAlpha) return false;
  const lower = rawAlpha.toLowerCase();
  if (!VALID_SHORT_LOWER_OR_TITLE.has(lower) && !COMMON_SHORT_LATIN_RE.test(rawAlpha)) {
    return false;
  }
  // Reject malformed lower+UPPER OCR flips like "oF", "iS", "tO", "aN"
  if (/^[a-z][A-Z]$/.test(rawAlpha)) return false;
  // Reject ambiguous lowercase Latin-only prepositions/abbreviations like "ie", "re", "la", "el", "es" unless valid uppercase/all-caps context
  if (/^[a-z]{2}$/.test(rawAlpha) && !VALID_SHORT_LOWER_OR_TITLE.has(lower)) {
    return false;
  }
  return true;
}

/**
 * Detects unambiguous intra-word OCR corruption inside a single whitespace token:
 * e.g. replacement glyphs (`coure`, `hve`), fused digits/underscores (`8t_h`, `S48©`, `Sid'6`),
 * broken colons (`Pei:sia`), abnormal mid-word apostrophes (`th'e`), or OCR-flipped casing (`SQme`, `oF`).
 */
export function isOcrCorruptToken(token: string, isAllCapsLine = false): boolean {
  const t = token.trim();
  if (!t) return false;
  if (/[\uFFFD\u25CC]/.test(t)) return true;
  if (OCR_HALLUCINATION_SYMBOLS_RE.test(t) && /[A-Za-z0-9]/.test(t)) return true;

  // Strip surrounding outer quotes/brackets/terminal sentence punctuation for intra-word analysis
  const core = t.replace(/^[("'“‘[{<]+|[)"'”’\]}>.,;!?]+$/g, "");
  if (!core) return false;

  // Mixed digit + underscore/alpha mashups like "8t_h", "t_h" (allow URLs/code identifiers only when long snake_case)
  if (/[A-Za-z0-9]_[A-Za-z0-9]/.test(core) && core.length <= 12) return true;

  // Colon embedded inside alphabetic word (e.g. "Pei:sia"), excluding URLs/protocols
  if (/[A-Za-z]{2,}:[A-Za-z]{2,}/.test(core) && !/^(?:https?|mailto|ftp|tel):/i.test(core)) {
    return true;
  }

  // Digit fused inside lowercase letters or weird digit+punctuation+alpha OCR artifacts ("8th" is valid, "8t_h" or "Sid'6" is not)
  if (/^[A-Za-z]+'?\d+$/.test(core) && core.includes("'")) return true;
  if (/[a-z]\d+[a-z]{2,}/.test(core) && !/^(?:mp3|mp4|h2o|co2|b2b|b2c|p2p|3d|2d|x86)$/i.test(core)) {
    return true;
  }

  // Clipped trailing apostrophe on lowercase OCR noise ("gaa’") when not wrapped in quotes or plural/informal s'/n'
  const plainNoSentenceEnd = t.replace(/[.,;!?]+$/, "");
  if (!/^['"“‘]/.test(plainNoSentenceEnd) && /^[a-z]{2,}[a-mo-rt-z]['’]$/.test(plainNoSentenceEnd)) {
    return true;
  }

  // Mid-word apostrophe followed by 1 letter that isn't a genuine English contraction/possessive ("th'e", "wh'o")
  if (/^[a-z]{2,}'[a-z]$/.test(core) && !/'[sdmt]$/.test(core)) return true;

  // Abnormal case flip in 2-letter tokens ("oF", "iS") or double-cap / stray trailing-cap ("SQme", "ISlamic", "DaanSy")
  if (!isAllCapsLine) {
    if (/^[a-z][A-Z]$/.test(core)) return true;
    if (
      /^[A-Z]{2,3}[a-z]{2,}$/.test(core) &&
      !PLURAL_ACRONYM_RE.test(core) &&
      !UPPER_ACRONYMS_RE.test(core) &&
      !/^Mc[A-Z]/.test(core)
    ) {
      return true;
    }
    if (
      /^[A-Z][a-z]{2,}[A-Z][a-z]$/.test(core) &&
      !/^(?:Mc|Mac|De|La|Le|Di|Du)[A-Z]/.test(core)
    ) {
      return true;
    }
    if (/^[a-z]{1,3}[A-Z][a-z]{1,5}$/.test(core) && !isKnownTechOrAcronymToken(core)) {
      return true;
    }
  }

  return false;
}

/** Count unambiguously corrupted OCR tokens inside text along with total token count. */
export function countOcrCorruptTokens(text: string): { corrupt: number; total: number } {
  const trimmed = text.trim();
  if (!trimmed) return { corrupt: 0, total: 0 };
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const latin = trimmed.match(LATIN_WORD_RE)?.join("").length ?? 0;
  const upperCount = trimmed.match(/[A-ZÀ-Ý]/g)?.length ?? 0;
  const isAllCaps = latin > 0 && upperCount / latin >= 0.72;

  let corrupt = 0;
  for (const tok of tokens) {
    if (isOcrCorruptToken(tok, isAllCaps)) corrupt += 1;
  }
  // Spaced-period OCR artifact like "B .C ." or "B . C ."
  const spacedPeriodClusters = trimmed.match(/\b[A-Za-z]\s+\.[A-Za-z]?\s*\./g)?.length ?? 0;
  corrupt += spacedPeriodClusters;

  return { corrupt, total: tokens.length };
}

/**
 * Fraction of characters in a RAW (pre-sanitised) string that came out of the
 * PDF broken. Mapped standard bullets/symbols (\uF0B7 etc.) are NOT counted as damaged.
 */
export function glyphDamageRatio(raw: string): number {
  if (!raw) return 0;
  const { text: mapped } = mapKnownPuaGlyphs(raw);
  const directDamaged =
    (mapped.match(DAMAGED_GLYPH_RE)?.length ?? 0) + (mapped.match(ORPHAN_MARK_RE)?.length ?? 0);
  // If Devanagari/Arabic is mixed with Balinese/Ol-Chiki/Cyrillic-Ext-C/Vedic-Ext
  // glyphs, the PDF font's ToUnicode CMap is corrupted and outputs wrong symbols.
  const hasIndicOrRtl = /[\u0900-\u097F\u0600-\u06FF]/.test(mapped);
  const corruptMix = hasIndicOrRtl ? (mapped.match(CORRUPT_CMAP_MIX_RE)?.length ?? 0) : 0;
  return (directDamaged + corruptMix * 2) / Math.max(1, mapped.length);
}

/**
 * Devanagari text without any vowel signs over a long stretch means the
 * matras were dropped by the extractor — the text is unreadable Hindi.
 */
export function devanagariLooksBroken(text: string): boolean {
  if (!DEVANAGARI_RE.test(text)) return false;
  const letters = text.match(/[\u0900-\u097F]/g)?.length ?? 0;
  if (letters < 40) return false;
  const marks = text.match(DEVANAGARI_MARK_RE)?.length ?? 0;
  // Natural Hindi prose carries a matra/virama on ~25-35% of its letters;
  // a broken CID mapping drops most of them (observed ~10%).
  return marks / letters < 0.15;
}

const NON_LATIN_PROSE_RE =
  /[\u0600-\u06FF]|[\u0900-\u097F]|[\u0980-\u09FF]|[\u0A00-\u0A7F]|[\u0A80-\u0AFF]|[\u0B00-\u0B7F]|[\u0B80-\u0BFF]|[\u0C00-\u0C7F]|[\u0C80-\u0CFF]|[\u0D00-\u0D7F]|[\u3040-\u30FF\u4E00-\u9FFF]/g;
const COMMON_SHORT_LATIN_RE =
  /^(a|i|o|an|as|at|be|by|do|go|he|if|in|is|it|me|my|no|of|on|or|so|to|up|us|we|am|hi|ok|oh|ah|ha|eh|yo|ya|ex|vs|eg|ie|re|de|la|le|el|en|co|mr|ms|dr|st|pm|et|al|cm|mm|km|kg|lb|hr|yr|wk|mo)$/i;

/**
 * 0 = clean prose, 1 = pure garbage. Tuned against OCR noise, woodcut ornament
 * hallucinations (`ee oe S48© € blah JerSaag...`, `8". ¢ « Se ©`, `hee ie`), and
 * PDF glyph soup while preserving genuine prose, ALL-CAPS titles, acronyms, dialogue,
 * Roman numerals, and math.
 */
export function garbageScore(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 1;

  // Never misclassify valid mathematical equations/formulas/expressions as garbage.
  if (hasMathEquationSyntax(trimmed)) return 0;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const latin = trimmed.match(LATIN_WORD_RE)?.join("").length ?? 0;
  const nonLatin = trimmed.match(NON_LATIN_PROSE_RE)?.length ?? 0;
  const symbolMatches =
    trimmed.match(/[=|\\/<>[\]{}~^_`@#$%*+—–\-.;:!?,()'"©®™€£¥¢«»¬¦§†‡•]/g)?.length ?? 0;
  const hardSymbols =
    trimmed.match(/[=|\\/<>[\]{}~^_`@#$%*+—©®™€£¥¢«»¬¦§†‡]/g)?.length ?? 0;
  const alphaCount = latin + nonLatin;

  // Unambiguous replacement glyph / broken CMap tokens anywhere in a short line
  if (/[\uFFFD\u25CC]/.test(trimmed) && trimmed.length < 40) {
    return 0.9;
  }

  // Short fragments (< 8 chars): catch OCR specks like `ee`, `hee ie`, `. 1 --`, `1 4 h`, `2 os BE`
  // while keeping real short headings/dialogue like `Part I`, `Day 1`, `Oh, ok`, `1984`, `Ctrl+C`, `End`.
  if (trimmed.length < 8) {
    if (alphaCount === 0) {
      return /^\d{1,5}[.)]?$/.test(trimmed) ? 0 : 0.95;
    }
    if (tokens.length === 1) {
      const tok = tokens[0];
      const cleanTok = tok.replace(/[.,!?:;'"]+$/, "");
      if (hardSymbols >= 1 || isOcrCorruptToken(tok, false)) return 0.9;
      if (nonLatin >= 1) return 0;
      if (/^[A-Za-zÀ-ÿ]{3,}$/.test(cleanTok) || ROMAN_NUMERAL_RE.test(cleanTok) || /^\d+$/.test(cleanTok)) {
        return 0;
      }
      if (/^[A-Za-zÀ-ÿ]{1,2}$/.test(cleanTok) && isValidShortLatinWord(cleanTok)) {
        return 0;
      }
      return 0.85;
    }
    if (tokens.length >= 2) {
      const hasCorrupt = tokens.some((tok) => isOcrCorruptToken(tok, false));
      if (hasCorrupt || hardSymbols >= 1) return 0.9;

      const hasCleanCapitalOrLongWord = tokens.some((tok) => {
        const cleanTok = tok.replace(/[.,!?:;'"]+$/, "");
        if (isKnownTechOrAcronymToken(cleanTok)) return true;
        if (/^[\u0900-\u097F\u0600-\u06FF]{2,}$/.test(cleanTok)) return true;
        if (cleanTok.length >= 4 && /^[A-Za-zÀ-ÿ]+$/.test(cleanTok)) return true;
        // 3-letter words count cleanly when Capitalized (`Day 1`, `Yes`, `End`, `The`) or paired with valid prose
        return cleanTok.length === 3 && /^[A-Z][a-z]{2}$/.test(cleanTok);
      });
      if (!hasCleanCapitalOrLongWord) {
        const allCleanShort = tokens.every((tok) => {
          const cleanTok = tok.replace(/[.,!?:;'"]+$/, "");
          return (
            isValidShortLatinWord(cleanTok) ||
            isKnownTechOrAcronymToken(cleanTok) ||
            /^[\u0900-\u097F\u0600-\u06FF]{2,}$/.test(cleanTok) ||
            ROMAN_NUMERAL_RE.test(cleanTok)
          );
        });
        if (!allCleanShort || /\d/.test(trimmed) || symbolMatches >= 2) {
          return 0.88;
        }
      }
    }
    return 0;
  }

  // Genuine non-Latin prose (clean Hindi/Urdu/CJK without heavy Latin+symbol soup)
  // is evaluated by dedicated script checks (glyphDamageRatio / devanagariLooksBroken).
  if (nonLatin / trimmed.length >= 0.4 && latin / trimmed.length < 0.22 && hardSymbols <= 1) {
    return 0;
  }
  if (latin / trimmed.length < 0.2 && nonLatin === 0) {
    return hardSymbols / trimmed.length >= 0.15 || symbolMatches / trimmed.length >= 0.4 ? 0.9 : 0;
  }

  const upperCount = trimmed.match(/[A-ZÀ-Ý]/g)?.length ?? 0;
  const isAllCapsHeadingLine = latin > 0 && nonLatin === 0 && upperCount / latin >= 0.72;
  const pipeOrBackslashCount = trimmed.match(/[|\\]/g)?.length ?? 0;

  let suspicious = 0;
  let realProseWords = 0;

  for (const token of tokens) {
    const word = token.replace(/[^A-Za-zÀ-ÿ]/g, "");
    const indicWord = token.replace(/[^\u0900-\u097F\u0600-\u06FF]/g, "");
    const hasDigit = /\d/.test(token);
    const hasHardSym = OCR_HALLUCINATION_SYMBOLS_RE.test(token) || /[*#©€¢«»|]/.test(token);
    const isSymbolOnly =
      (word.length === 0 && indicWord.length === 0 && !hasDigit) ||
      (OCR_HALLUCINATION_SYMBOLS_RE.test(token) && word.length <= 2);

    const isKnownTechOrAcronym = isKnownTechOrAcronymToken(word);
    const isCorruptTok = isOcrCorruptToken(token, isAllCapsHeadingLine);

    // Mixed Devanagari/Arabic 1-2 char hallucinations inside ASCII noise lines
    const isMixedIndicNoise =
      indicWord.length > 0 &&
      indicWord.length <= 2 &&
      latin > 0 &&
      hardSymbols >= 1;

    // Very short fragments that are not real English words or Roman numerals/units.
    // Never exempt a letter via MATH_VAR_RE when the token mixes digits or OCR symbols (`S48©`, `*e`).
    const cleanMathToken = !hasDigit && !hasHardSym && MATH_VAR_RE.test(word);
    const isStub =
      word.length > 0 &&
      word.length <= 2 &&
      !isValidShortLatinWord(word) &&
      !ROMAN_NUMERAL_RE.test(word) &&
      !cleanMathToken &&
      !isKnownTechOrAcronym;

    const isShout =
      !isAllCapsHeadingLine &&
      /^[A-Z]{2,4}$/.test(word) &&
      !ROMAN_NUMERAL_RE.test(word) &&
      !isKnownTechOrAcronym &&
      (pipeOrBackslashCount > 0 || hardSymbols > 0 || !/[AEIOU]/.test(word) || word.length <= 3);

    const isVowelless =
      word.length >= 4 &&
      !/[aeiouyAEIOUY]/.test(word) &&
      !ROMAN_NUMERAL_RE.test(word) &&
      !isKnownTechOrAcronym;

    const isOcrMixedCase =
      !isAllCapsHeadingLine &&
      /^[a-z]{1,3}[A-Z][a-z]{1,5}$/.test(word) &&
      !/^(eBook|iOS|iPad|iPod|iMac|eBay|dBm|kHz|mAh|mEq|pKa|pH|mRNA|tRNA|gRPC|macOS)$/i.test(word);

    // Token like `*e`, `S48©`, `Sid'6` mixing noise chars with 1-3 letters
    const isMixedNoiseToken =
      hasHardSym &&
      !/^\$\d/.test(token) &&
      !/^(?:©|Copyright)$/i.test(token) &&
      (word.length <= 3 || hasDigit);

    if (
      !isOcrMixedCase &&
      !isCorruptTok &&
      !isMixedNoiseToken &&
      !isShout &&
      !isVowelless &&
      ((word.length >= 3 && /[aeiouyAEIOUY]/.test(word) && !/^[A-Z]{2,4}$/.test(word)) ||
        isKnownTechOrAcronym)
    ) {
      realProseWords++;
    }

    if (
      isSymbolOnly ||
      isMixedIndicNoise ||
      isStub ||
      isShout ||
      isVowelless ||
      isOcrMixedCase ||
      isCorruptTok ||
      isMixedNoiseToken
    ) {
      suspicious++;
    }
  }

  // Compact 2-3 token lines (e.g. headings vs `Ex ASE आ`, `oF 68 DaanSy`, `8". ¢ « Se ©`):
  // Keep valid 2-3 word prose headings intact (`suspicious === 0`), flag symbol/corrupt noise.
  if (tokens.length < 4) {
    if (nonLatin > 0 && latin > 0 && hardSymbols >= 1) return 0.85;
    if (suspicious >= 2 || (suspicious >= 1 && (hardSymbols >= 1 || tokens.length <= 2))) {
      const symbolDensityShort = hardSymbols / trimmed.length;
      return Math.min(1, suspicious / tokens.length + symbolDensityShort * 2);
    }
    return 0;
  }

  // If the sentence has clear normal prose structure and zero pipe/backslash/symbol OCR corruption,
  // temper mild acronym density so legitimate sentences with uppercase acronyms are never deleted.
  if (
    pipeOrBackslashCount === 0 &&
    hardSymbols === 0 &&
    suspicious <= 1 &&
    realProseWords >= tokens.length * 0.65
  ) {
    return Math.min(0.4, (suspicious / tokens.length) * 0.5);
  }

  const symbolDensity = hardSymbols / trimmed.length;
  return Math.min(1, suspicious / tokens.length + symbolDensity * 2);
}

/** A line the reader must never render as book content. */
export function isGarbageLine(text: string): boolean {
  return garbageScore(text) >= 0.55;
}

/**
 * Publisher / distributor boilerplate. Project Gutenberg wraps every book in a
 * licence header + footer that is not part of the work itself.
 */
const BOILERPLATE_RE: RegExp[] = [
  /\*{3}\s*(START|END) OF (THE|THIS) PROJECT GUTENBERG/i,
  /\*{3}\s*(START|END) OF .*GUTENBERG EBOOK/i,
  /^\s*The Project Gutenberg (EBook|eBook|Etext)/i,
  /Project Gutenberg(-tm| Literary Archive Foundation)?\s+(License|licence)/i,
  /www\.gutenberg\.(org|net)/i,
  /^\s*Produced by .{0,120}(Proofread|Distributed|Online)/i,
  /^\s*(Release Date|Posting Date|Last Updated|Character set encoding|Language)\s*:/i,
  /almost no restrictions whatsoever\. ?You may copy it/i,
  /^\s*(Updated editions will replace|This eBook is for the use of anyone)/i,
  /^\s*(END OF THE PROJECT GUTENBERG|Section \d+\.\s+Information about)/i,
];

export function isBoilerplate(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  return BOILERPLATE_RE.some((re) => re.test(t));
}

export interface PageQuality {
  /** True when the page's text layer cannot be trusted for reflow. */
  unusable: boolean;
  glyphDamage: number;
  garbageRatio: number;
  reason: "ok" | "glyph-damage" | "broken-script" | "ocr-noise" | "empty";
}

export interface AssessPageTextOptions {
  /** True when the PDF draws invisible Tr=3 OCR text behind/over a page scan. */
  hasInvisibleOcrText?: boolean;
  /** True when the page contains a full-page raster image layer. */
  hasFullPageImage?: boolean;
}

/**
 * Verdict for one PDF page, computed from the RAW extracted lines.
 * `unusable` → the extractor runs clean OCR or renders the original page image instead.
 */
export function assessPageText(
  rawLines: string[],
  options?: AssessPageTextOptions,
): PageQuality {
  const nonEmpty = rawLines.map((l) => l.trim()).filter(Boolean);
  const joined = nonEmpty.join(" ");
  const plain = joined.replace(/\s/g, "");
  if (plain.length < 12) {
    return { unusable: true, glyphDamage: 0, garbageRatio: 0, reason: "empty" };
  }

  const { text: mapped } = mapKnownPuaGlyphs(joined);
  const replacementCount = mapped.match(/[\uFFFD\u25CC]/g)?.length ?? 0;
  const glyphDamage = glyphDamageRatio(joined);

  if (
    glyphDamage > 0.03 ||
    replacementCount >= 2 ||
    (options?.hasInvisibleOcrText && replacementCount >= 1)
  ) {
    return { unusable: true, glyphDamage: Math.max(glyphDamage, replacementCount / Math.max(1, mapped.length)), garbageRatio: 0, reason: "glyph-damage" };
  }

  if (devanagariLooksBroken(joined)) {
    return { unusable: true, glyphDamage, garbageRatio: 0, reason: "broken-script" };
  }

  const { corrupt: corruptTokens, total: totalTokens } = countOcrCorruptTokens(joined);
  const corruptRate = totalTokens > 0 ? corruptTokens / totalTokens : 0;

  // Embedded hidden OCR layers (`Tr=3`) with intra-word OCR corruption (`Pei:sia`, `8t_h`, `th'e`, `SQme`)
  // must NOT masquerade as clean digital text.
  if (
    options?.hasInvisibleOcrText &&
    totalTokens >= 8 &&
    (corruptRate >= 0.025 || corruptTokens >= 3)
  ) {
    return {
      unusable: true,
      glyphDamage,
      garbageRatio: Math.max(0.5, Number(corruptRate.toFixed(3))),
      reason: "ocr-noise",
    };
  }

  const substantial = nonEmpty.filter((l) => l.length >= 12);
  const badSubstantial = substantial.filter((l) => isGarbageLine(l)).length;
  const garbageRatio = substantial.length ? badSubstantial / substantial.length : 0;
  const badAll = nonEmpty.filter((l) => isGarbageLine(l)).length;
  const overallBadRatio = nonEmpty.length ? badAll / nonEmpty.length : 0;

  if (
    (substantial.length >= 4 && garbageRatio >= (options?.hasInvisibleOcrText ? 0.25 : 0.5)) ||
    (substantial.length >= 1 && plain.length < 180 && (garbageRatio >= 0.5 || overallBadRatio >= 0.5)) ||
    (nonEmpty.length >= 2 && overallBadRatio >= (options?.hasInvisibleOcrText ? 0.35 : 0.55)) ||
    (!options?.hasInvisibleOcrText && totalTokens >= 20 && corruptRate >= 0.08 && corruptTokens >= 4)
  ) {
    return {
      unusable: true,
      glyphDamage,
      garbageRatio: Math.max(garbageRatio, overallBadRatio, corruptRate),
      reason: "ocr-noise",
    };
  }

  return { unusable: false, glyphDamage, garbageRatio, reason: "ok" };
}

export interface OcrParagraphCandidate {
  text: string;
  confidence: number;
  bbox?: [number, number, number, number];
}

export interface OcrFidelityResult<T extends OcrParagraphCandidate> {
  usable: boolean;
  paragraphs: T[];
  weightedConfidence: number;
  reason?: string;
}

/**
 * Strips woodcut/ornament hallucinations and low-confidence OCR speckles, then
 * enforces a strict page-level fidelity gate so unreadable/degraded scans fall
 * back to the crisp original page image instead of showing garbled words.
 */
export function filterAndAssessOcrParagraphs<T extends OcrParagraphCandidate>(
  rawParagraphs: T[],
): OcrFidelityResult<T> {
  if (!rawParagraphs.length) {
    return { usable: false, paragraphs: [], weightedConfidence: 0, reason: "empty" };
  }

  const rawNonEmpty = rawParagraphs
    .map((p) => ({ ...p, text: p.text.trim() }))
    .filter((p) => p.text.length >= 2 && !isBoilerplate(p.text));
  const rawNonWsChars = rawNonEmpty.reduce((sum, p) => sum + p.text.replace(/\s/g, "").length, 0);

  const kept: T[] = [];
  for (const para of rawNonEmpty) {
    if (isGarbageLine(para.text)) continue;
    // Reject low-confidence short/ornamental fragments (e.g. woodcut crests/borders read as gibberish)
    if (para.confidence < 0.6 && para.text.length < 110) continue;
    // Reject any single paragraph containing replacement glyphs or severe intra-word OCR corruption
    if (/[\uFFFD\u25CC]/.test(para.text)) continue;
    const tokStats = countOcrCorruptTokens(para.text);
    if (para.confidence < 0.72 && tokStats.corrupt >= 1 && tokStats.total <= 12) continue;
    kept.push(para);
  }

  if (!kept.length) {
    return { usable: false, paragraphs: [], weightedConfidence: 0, reason: "all-filtered" };
  }

  const keptJoined = kept.map((p) => p.text).join(" ");
  const keptChars = keptJoined.replace(/\s/g, "").length;
  if (keptChars < 8) {
    return { usable: false, paragraphs: [], weightedConfidence: 0, reason: "too-short" };
  }

  // Weighted confidence across surviving prose
  let confWeightSum = 0;
  let weightTotal = 0;
  let lowConfChars = 0;
  for (const p of kept) {
    const w = Math.max(1, p.text.length);
    confWeightSum += p.confidence * w;
    weightTotal += w;
    if (p.confidence < 0.68) lowConfChars += p.text.length;
  }
  const weightedConfidence = Number((confWeightSum / Math.max(1, weightTotal)).toFixed(3));
  const lowConfFraction = lowConfChars / Math.max(1, keptChars);

  if (devanagariLooksBroken(keptJoined) || glyphDamageRatio(keptJoined) > 0.005) {
    return { usable: false, paragraphs: [], weightedConfidence, reason: "broken-script" };
  }

  if (assessPageText(kept.map((p) => p.text)).unusable) {
    return { usable: false, paragraphs: [], weightedConfidence, reason: "page-unusable" };
  }

  const { corrupt, total } = countOcrCorruptTokens(keptJoined);
  const corruptRate = total > 0 ? corrupt / total : 0;
  const keptRatio = rawNonWsChars > 0 ? keptChars / rawNonWsChars : 1;
  const highPuritySurvivingProse = weightedConfidence >= 0.86 && corrupt === 0 && lowConfFraction === 0;
  const minKeptRatio = highPuritySurvivingProse ? 0.42 : 0.55;

  // Reject degraded scans where too much of the page had to be dropped or confidence/purity is uncertain,
  // so Flow Mode shows the crisp original scanned page rather than missing or corrupted words.
  if (
    weightedConfidence < 0.75 ||
    lowConfFraction > 0.2 ||
    (total >= 15 && (corruptRate > 0.035 || corrupt >= 3)) ||
    (rawNonWsChars >= 120 && keptRatio < minKeptRatio)
  ) {
    return { usable: false, paragraphs: [], weightedConfidence, reason: "low-fidelity" };
  }

  return { usable: true, paragraphs: kept, weightedConfidence };
}
