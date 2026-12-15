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

function isKnownTechOrAcronymToken(word: string): boolean {
  if (!word) return false;
  return UPPER_ACRONYMS_RE.test(word) || TECH_PROSE_WORDS_RE.test(word);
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
 * 0 = clean prose, 1 = pure garbage. Tuned against OCR noise and PDF glyph
 * soup like: `i = HE EE | v' : TEE egy. ih = el HE ; : 1 i SAR ii] ik LE el 2`
 * or mixed-script OCR speckles while preserving genuine prose, ALL-CAPS titles,
 * acronyms (`NASA`, `AI`, `HTTP`, `Ctrl`, `Sync`), dialogue (`Oh`, `Ha`), Roman numerals, and math.
 */
export function garbageScore(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 1;

  // Never misclassify valid mathematical equations/formulas/expressions as garbage.
  if (hasMathEquationSyntax(trimmed)) return 0;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const latin = trimmed.match(LATIN_WORD_RE)?.join("").length ?? 0;
  const nonLatin = trimmed.match(NON_LATIN_PROSE_RE)?.length ?? 0;
  const symbolMatches = trimmed.match(/[=|\\/<>[\]{}~^_`@#$%*+—–\-.;:!?,()'"]/g)?.length ?? 0;
  const alphaCount = latin + nonLatin;

  // Short fragments (< 8 chars): catch OCR specks like `. 1 --`, `1 4 h`, `2 os BE`
  // while keeping real short headings/dialogue like `Part I`, `Day 1`, `Oh, ok`, `1984`, `Ctrl+C`.
  if (trimmed.length < 8) {
    if (alphaCount === 0) {
      return /^\d{1,5}[.)]?$/.test(trimmed) ? 0 : 0.95;
    }
    if (tokens.length >= 2) {
      const hasCleanMultiCharWord = tokens.some((tok) => {
        const lettersOnly = tok.replace(/[^\u0900-\u097FA-Za-zÀ-ÿ\u0600-\u06FF]/g, "");
        if (isKnownTechOrAcronymToken(lettersOnly)) return true;
        if (lettersOnly.length >= 3) {
          return /^[\u0900-\u097FA-Za-zÀ-ÿ\u0600-\u06FF]+$/.test(tok.replace(/[.,!?:;'"]+$/, ""));
        }
        return false;
      });
      if (!hasCleanMultiCharWord) {
        const allCleanShort = tokens.every((tok) => {
          const cleanTok = tok.replace(/[.,!?:;'"]+$/, "");
          return (
            COMMON_SHORT_LATIN_RE.test(cleanTok) ||
            isKnownTechOrAcronymToken(cleanTok) ||
            /^[\u0900-\u097F\u0600-\u06FF]{2,}$/.test(cleanTok) ||
            ROMAN_NUMERAL_RE.test(cleanTok)
          );
        });
        if (!allCleanShort || /\d/.test(trimmed) || symbolMatches >= 2) {
          return 0.85;
        }
      }
    }
    return 0;
  }

  // Genuine non-Latin prose (clean Hindi/Urdu/CJK without heavy Latin+symbol soup)
  // is evaluated by dedicated script checks (glyphDamageRatio / devanagariLooksBroken).
  const hardSymbols = trimmed.match(/[=|\\/<>[\]{}~^_`@#$%*+—]/g)?.length ?? 0;
  if (nonLatin / trimmed.length >= 0.4 && latin / trimmed.length < 0.22 && hardSymbols <= 1) {
    return 0;
  }
  if (latin / trimmed.length < 0.2 && nonLatin === 0) {
    return hardSymbols / trimmed.length >= 0.15 || symbolMatches / trimmed.length >= 0.4 ? 0.9 : 0;
  }

  if (tokens.length < 4) {
    // Even short 2-3 token lines with mixed non-Latin/Latin/symbol soup (e.g. `Ex ASE आ`) are OCR noise.
    if (nonLatin > 0 && latin > 0 && hardSymbols >= 1) return 0.85;
    return 0;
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
    const isSymbolOnly = word.length === 0 && indicWord.length === 0 && !hasDigit;

    const isKnownTechOrAcronym = isKnownTechOrAcronymToken(word);

    // Mixed Devanagari/Arabic 1-2 char hallucinations inside ASCII noise lines (e.g. `ही`, `आ`, `जा`, `नस` among `=`, `-`, `L oy`)
    const isMixedIndicNoise =
      indicWord.length > 0 &&
      indicWord.length <= 2 &&
      latin > 0 &&
      hardSymbols >= 1;

    // Very short fragments that are not real English words or Roman numerals/units.
    const isStub =
      word.length > 0 &&
      word.length <= 2 &&
      !COMMON_SHORT_LATIN_RE.test(word) &&
      !ROMAN_NUMERAL_RE.test(word) &&
      !MATH_VAR_RE.test(word) &&
      !isKnownTechOrAcronym;

    // ALLCAPS fragments mixed inside normal mixed-case prose — exempt real acronyms (NASA, AI, HTTP)
    // and only treat 2-4 uppercase tokens as suspicious when not recognized acronyms or accompanied by OCR noise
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

    if (
      !isOcrMixedCase &&
      !isShout &&
      !isVowelless &&
      ((word.length >= 3 && /[aeiouyAEIOUY]/.test(word) && !/^[A-Z]{2,4}$/.test(word)) ||
        isKnownTechOrAcronym)
    ) {
      realProseWords++;
    }

    if (isSymbolOnly || isMixedIndicNoise || isStub || isShout || isVowelless || isOcrMixedCase) {
      suspicious++;
    }
  }

  // If the sentence has clear normal prose structure and zero pipe/backslash OCR corruption,
  // temper mild acronym density so legitimate sentences with uppercase acronyms are never deleted.
  if (
    pipeOrBackslashCount === 0 &&
    hardSymbols === 0 &&
    suspicious <= 1 &&
    realProseWords >= tokens.length * 0.65
  ) {
    return Math.min(0.4, (suspicious / tokens.length) * 0.5);
  }

  const symbolDensity =
    (trimmed.match(/[=|\\/<>[\]{}~^_`@#$%*+]/g)?.length ?? 0) / trimmed.length;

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

/**
 * Verdict for one PDF page, computed from the RAW extracted lines.
 * `unusable` → the extractor renders the page as an image instead.
 */
export function assessPageText(rawLines: string[]): PageQuality {
  const nonEmpty = rawLines.map((l) => l.trim()).filter(Boolean);
  const joined = nonEmpty.join(" ");
  const plain = joined.replace(/\s/g, "");
  if (plain.length < 12) {
    return { unusable: true, glyphDamage: 0, garbageRatio: 0, reason: "empty" };
  }

  const glyphDamage = glyphDamageRatio(joined);
  if (glyphDamage > 0.03) {
    return { unusable: true, glyphDamage, garbageRatio: 0, reason: "glyph-damage" };
  }

  if (devanagariLooksBroken(joined)) {
    return { unusable: true, glyphDamage, garbageRatio: 0, reason: "broken-script" };
  }

  const substantial = nonEmpty.filter((l) => l.length >= 12);
  const badSubstantial = substantial.filter((l) => isGarbageLine(l)).length;
  const garbageRatio = substantial.length ? badSubstantial / substantial.length : 0;
  const badAll = nonEmpty.filter((l) => isGarbageLine(l)).length;
  const overallBadRatio = nonEmpty.length ? badAll / nonEmpty.length : 0;

  if (
    (substantial.length >= 4 && garbageRatio >= 0.5) ||
    (substantial.length >= 1 && plain.length < 180 && (garbageRatio >= 0.5 || overallBadRatio >= 0.5)) ||
    (nonEmpty.length >= 2 && overallBadRatio >= 0.55)
  ) {
    return {
      unusable: true,
      glyphDamage,
      garbageRatio: Math.max(garbageRatio, overallBadRatio),
      reason: "ocr-noise",
    };
  }

  return { unusable: false, glyphDamage, garbageRatio, reason: "ok" };
}
