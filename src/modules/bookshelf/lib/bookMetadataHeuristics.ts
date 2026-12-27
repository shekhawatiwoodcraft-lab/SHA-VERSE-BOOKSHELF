import { BOOK_CATEGORIES, type BookCategory } from "@/lib/constants/bookshelf";
import { WORLD_LANGUAGES } from "@/lib/constants/languages";
import {
  assessIndicScriptCorruption,
  devanagariLooksBroken,
  glyphDamageRatio,
  isGarbageLine,
} from "../../../lib/reader/quality";
import { detectScriptLanguageFromTitle } from "../../../lib/reader/extractHeuristics";
import { normalizeReaderText } from "../../../lib/reader/sanitize";

export const MAX_BULK_BOOKS = 20;
export const MAX_BOOK_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB (matches storage limit)
export const SUPPORTED_BOOK_EXTENSIONS = ["pdf"] as const;
export const PDF_ONLY_UPLOAD_MESSAGE =
  "Only PDF books can be uploaded right now (EPUB, HTML, and other formats are on hold).";

const ALLOWED_PDF_MIME_TYPES = new Set([
  "application/pdf",
  "application/x-pdf",
  "application/acrobat",
  "applications/vnd.pdf",
  "text/pdf",
  "text/x-pdf",
  "application/octet-stream",
]);

export function isSupportedBookUploadFile(file: {
  name: string;
  type?: string | null;
}): boolean {
  const name = (file.name || "").trim().toLowerCase();
  const ext = name.includes(".") ? name.split(".").pop() || "" : "";
  if (!SUPPORTED_BOOK_EXTENSIONS.includes(ext as (typeof SUPPORTED_BOOK_EXTENSIONS)[number])) {
    return false;
  }
  const mime = (file.type || "").trim().toLowerCase();
  if (mime && !ALLOWED_PDF_MIME_TYPES.has(mime)) {
    return false;
  }
  return true;
}

export interface PageLineSample {
  text: string;
  fontSize: number;
}

export interface PageTextSample {
  pageNumber: number;
  lines: PageLineSample[];
}

export interface DetectedBookMetadata {
  title: string;
  author: string;
  category: BookCategory;
  language: string;
  description: string;
  pages: number;
  subjects: string[];
  sampleText: string;
}

const VALID_LANGUAGES_SET = new Set<string>(WORLD_LANGUAGES);

const ISO_TO_WORLD_LANGUAGE: Record<string, string> = {
  en: "English",
  eng: "English",
  hi: "Hindi",
  hin: "Hindi",
  ur: "Urdu",
  urd: "Urdu",
  ar: "Arabic",
  ara: "Arabic",
  fa: "Farsi",
  fas: "Farsi",
  per: "Farsi",
  bn: "Bengali",
  ben: "Bengali",
  pa: "Punjabi",
  pan: "Punjabi",
  mr: "Marathi",
  mar: "Marathi",
  gu: "Gujarati",
  guj: "Gujarati",
  ta: "Tamil",
  tam: "Tamil",
  te: "Telugu",
  tel: "Telugu",
  kn: "Kannada",
  kan: "Kannada",
  zh: "Mandarin Chinese",
  zho: "Mandarin Chinese",
  chi: "Mandarin Chinese",
  ja: "Japanese",
  jpn: "Japanese",
  ko: "Korean",
  kor: "Korean",
  ru: "Russian",
  rus: "Russian",
  uk: "Ukrainian",
  ukr: "Ukrainian",
  es: "Spanish",
  spa: "Spanish",
  fr: "French",
  fra: "French",
  fre: "French",
  de: "German",
  deu: "German",
  ger: "German",
  pt: "Portuguese",
  por: "Portuguese",
  it: "Italian",
  ita: "Italian",
  tr: "Turkish",
  tur: "Turkish",
  nl: "Dutch",
  nld: "Dutch",
  dut: "Dutch",
  pl: "Polish",
  pol: "Polish",
  vi: "Vietnamese",
  vie: "Vietnamese",
  th: "Thai",
  tha: "Thai",
  id: "Indonesian",
  ind: "Indonesian",
  ms: "Malay",
  msa: "Malay",
  may: "Malay",
  he: "Hebrew",
  heb: "Hebrew",
  el: "Greek",
  ell: "Greek",
  gre: "Greek",
  sv: "Swedish",
  swe: "Swedish",
  no: "Norwegian",
  nb: "Norwegian",
  nn: "Norwegian",
  da: "Danish",
  dan: "Danish",
  fi: "Finnish",
  fin: "Finnish",
  ro: "Romanian",
  ron: "Romanian",
  rum: "Romanian",
  hu: "Hungarian",
  hun: "Hungarian",
  cs: "Czech",
  ces: "Czech",
  cze: "Czech",
  bg: "Bulgarian",
  bul: "Bulgarian",
  hr: "Croatian",
  sr: "Serbian",
  sk: "Slovak",
  sl: "Slovenian",
  ca: "Catalan",
  af: "Afrikaans",
  sw: "Swahili",
  tl: "Filipino",
  fil: "Filipino",
};

const JUNK_METADATA_PATTERNS: RegExp[] = [
  /^untitled(\s+\d+)?$/i,
  /^document\s*\d*$/i,
  /^doc\s*\d*$/i,
  /^book\s*\d*$/i,
  /^presentation\s*\d*$/i,
  /^slide\s*\d*$/i,
  /^microsoft\s+(word|powerpoint|excel)/i,
  /^adobe\s+(acrobat|indesign|illustrator|photoshop)/i,
  /^camscanner/i,
  /^ilovepdf/i,
  /^smallpdf/i,
  /^pdfcreator/i,
  /^libreoffice/i,
  /^openoffice/i,
  /^calibre/i,
  /^latex/i,
  /^tex$/i,
  /^scanned\s+document/i,
  /^admin(istrator)?$/i,
  /^user$/i,
  /^owner$/i,
  /^windows\s+user$/i,
  /^hp$/i,
  /^dell$/i,
  /^lenovo$/i,
  /^asus$/i,
  /^unknown$/i,
  /^n\/?a$/i,
  /^none$/i,
  /^[a-z]:\\/i,
  /\.(pdf|epub|mobi|docx?|pptx?|txt)$/i,
  /^\d{4}[-_/]\d{2}[-_/]\d{2}/,
];

export function cleanTextWhitespace(input: string): string {
  return input.split("\0").join("").replace(/\s+/g, " ").trim();
}

export function stripHtmlTags(input: string): string {
  return cleanTextWhitespace(
    input
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
  );
}

/**
 * Rejects common garbage strings injected by Word, Scanners, OS usernames, or PDF converters.
 */
export function isJunkMetadataValue(raw?: string | null): boolean {
  if (!raw) return true;
  const val = cleanTextWhitespace(raw);
  if (val.length < 2 || val.length > 180) return true;
  if (/^\d+$/.test(val)) return true;
  if (/^[\W_]+$/.test(val)) return true;
  return JUNK_METADATA_PATTERNS.some((re) => re.test(val));
}

const MINOR_TITLE_WORDS = new Set([
  "a", "an", "and", "as", "at", "by", "e", "for", "in", "of", "on", "or", "the", "to", "with",
  "al", "ul", "ud", "ur", "us", "un", "bin", "ibn", "ki", "ka", "ke",
]);

function capitalizeSegment(seg: string, forceMinorKeep: boolean): string {
  if (!seg) return seg;
  const lower = seg.toLowerCase();
  if (!forceMinorKeep && MINOR_TITLE_WORDS.has(lower)) return lower;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Formats flat ALL-CAPS/lowercase titles AND hyphenated slug titles like
 * "Faizan-e-junaid-baghdadi" -> "Faizan-e-Junaid-Baghdadi" while keeping
 * existing curated mixed-case titles (e.g. "iPhone", "JavaScript", "McKinsey") untouched.
 */
export function formatDisplayTitle(value: string): string {
  const cleaned = cleanTextWhitespace(value);
  const letters = cleaned.replace(/[^a-zA-Z]/g, "");
  if (!letters) return cleaned;

  const isAllUpper = letters === letters.toUpperCase();
  const isAllLower = letters === letters.toLowerCase();
  const looksLikeSlug =
    /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+){2,}$/.test(cleaned) &&
    cleaned.split("-").slice(1).some((part) => part.length >= 4 && part === part.toLowerCase());

  if (!isAllUpper && !isAllLower && !looksLikeSlug) return cleaned;

  return cleaned
    .split(/\s+/)
    .map((word, wordIdx) => {
      if (word.includes("-") && !word.startsWith("-") && !word.endsWith("-")) {
        return word
          .split("-")
          .map((part, partIdx) => capitalizeSegment(part, wordIdx === 0 && partIdx === 0))
          .join("-");
      }
      return capitalizeSegment(word, wordIdx === 0);
    })
    .join(" ");
}

function toTitleCaseIfFlat(value: string): string {
  return formatDisplayTitle(value);
}

/**
 * Cleans book filenames such as "Atomic_Habits_-_James_Clear_(z-lib.org).pdf"
 * into accurate Title and Author guesses.
 */
export function parseTitleAndAuthorFromFilename(filename: string): { title: string; author: string } {
  let base = filename.replace(/\.[^/.]+$/, "");
  // Remove common library/site watermarks and bracketed metadata tags
  base = base
    .replace(/\((?:z-lib\.org|pdfdrive(?:\.com)?|oceanofpdf(?:\.com)?|libgen[^)]*|anna'?s\s*archive[^)]*|1lib[^)]*|b-ok[^)]*)\)/gi, " ")
    .replace(/\[(?:z-lib\.org|pdfdrive|oceanofpdf|ebook|pdf|epub|retail|v\d+(?:\.\d+)?)\]/gi, " ")
    .replace(/_(?:oceanofpdf|z-lib|pdfdrive)(?:_com)?_/gi, " ")
    .replace(/\(\s*(?:19|20)\d{2}\s*\)\s*$/g, " ")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Strip trailing publisher bracket "[O'Reilly]" or leading "[Series]"
  base = base.replace(/^\[[^\]]+\]\s*/g, "").replace(/\s*\[[^\]]+\]$/g, "").trim();

  let title = base;
  let author = "";

  // Pattern 1: "Title by Author"
  const byMatch = /^(.{3,}?)\s+by\s+([^\s()[\]][^()[\]]{2,60})$/i.exec(base);
  if (byMatch) {
    title = byMatch[1].trim();
    author = byMatch[2].trim();
  } else {
    // Pattern 2: "Title - Author" or "Title — Author"
    const dashParts = base.split(/\s+[-–—]\s+/);
    if (dashParts.length >= 2) {
      const last = dashParts[dashParts.length - 1].trim();
      const first = dashParts.slice(0, -1).join(" - ").trim();
      // If the right-hand part looks like a person's name (2-4 words, no digits, short)
      const wordCount = last.split(/\s+/).length;
      if (first.length >= 2 && last.length >= 3 && last.length <= 50 && wordCount <= 5 && !/\d/.test(last)) {
        title = first;
        author = last;
      }
    }
  }

  title = cleanTextWhitespace(title.replace(/^[-–—.\s]+|[-–—.\s]+$/g, ""));
  author = cleanTextWhitespace(author.replace(/^[-–—.\s]+|[-–—.\s]+$/g, ""));

  return {
    title: toTitleCaseIfFlat(title || "Untitled Book"),
    author: author ? toTitleCaseIfFlat(author) : "",
  };
}

const SKIP_TITLE_LINE_RE =
  /^(table of contents|contents|preface|foreword|acknowledg(e)?ments?|dedication|copyright|all rights reserved|isbn\b|edition\b|published by|chapter\s+\d+|page\s+\d+|\d+|https?:\/\/|www\.)/i;

function cleanAuthorCandidate(raw: string): string {
  return cleanTextWhitespace(
    raw
      .replace(/^(?:written\s+by|authored\s+by|edited\s+by|compiled\s+by|translated\s+by|author\s*:|by\s+|लेखक\s*(?::|ः|-)?|مصنف\s*(?::|؛|-)?)\s*/i, "")
      .replace(/[,;.]\s*(?:ph\.?d\.?|m\.?d\.?|ed\.?|et al\.?).*$/i, "")
      .replace(/\s*\([^)]*\)\s*$/, "")
  );
}

function looksLikePersonName(text: string): boolean {
  const cleaned = cleanTextWhitespace(text);
  if (!cleaned || cleaned.length < 3 || cleaned.length > 60) return false;
  if (/\d|https?:|www\.|@|isbn|copyright|all rights reserved|edition|press|university|chapter/i.test(cleaned)) {
    return false;
  }
  const words = cleaned.split(/\s+/);
  if (words.length > 6) return false;
  return true;
}

/**
 * Extracts Title and Author directly from the visual typography & text of the first 1-3 PDF pages.
 */
export function extractTitleAuthorFromPageLines(pages: PageTextSample[]): {
  title?: string;
  author?: string;
} {
  let title: string | undefined;
  let author: string | undefined;

  const frontPages = pages.filter((p) => p.pageNumber >= 1 && p.pageNumber <= 3);

  // 1) Look for Title on Page 1 (or Page 2 if Page 1 has no text, e.g. image-only cover)
  for (const page of frontPages.slice(0, 2)) {
    const validLines = page.lines
      .map((l) => ({ text: cleanTextWhitespace(l.text), fontSize: l.fontSize }))
      .filter((l) => l.text.length >= 2 && l.text.length <= 120 && !SKIP_TITLE_LINE_RE.test(l.text));

    if (validLines.length === 0) continue;

    const maxFont = Math.max(...validLines.map((l) => l.fontSize || 12));
    // Collect top prominent lines within 82% of max font size (handles wrapped 2-3 line titles)
    const titleLines: string[] = [];
    let titleLastIndex = -1;
    for (let i = 0; i < validLines.length; i++) {
      const line = validLines[i];
      if ((line.fontSize || 12) >= maxFont * 0.82 && !/^(by|author)\b/i.test(line.text)) {
        if (titleLines.length === 0 || i === titleLastIndex + 1) {
          titleLines.push(line.text);
          titleLastIndex = i;
          if (titleLines.length >= 3) break;
        }
      } else if (titleLines.length > 0) {
        break;
      }
    }

    if (titleLines.length > 0) {
      const candidate = cleanTextWhitespace(titleLines.join(" "));
      if (!isJunkMetadataValue(candidate) && candidate.length <= 140) {
        title = toTitleCaseIfFlat(candidate);
      }
    }

    // Check lines right after title for "by Author" or a smaller-font author name
    for (let i = Math.max(0, titleLastIndex + 1); i < Math.min(validLines.length, titleLastIndex + 6); i++) {
      const lineText = validLines[i].text;
      if (/^(?:by|written\s+by|author\s*:|लेखक\s*(?::|ः|-)?|مصنف\s*(?::|؛|-)?)\s+/i.test(lineText)) {
        const cand = cleanAuthorCandidate(lineText);
        if (looksLikePersonName(cand) && !isJunkMetadataValue(cand)) {
          author = toTitleCaseIfFlat(cand);
          break;
        }
      }
      // Handle standalone "by" on one line followed by author name on next line
      if (/^by$/i.test(lineText) && validLines[i + 1]) {
        const cand = cleanAuthorCandidate(validLines[i + 1].text);
        if (looksLikePersonName(cand) && !isJunkMetadataValue(cand)) {
          author = toTitleCaseIfFlat(cand);
          break;
        }
      }
    }

    if (title) break;
  }

  // 2) Scan explicit author patterns across Pages 1-3 (cover, title page, copyright page)
  if (!author) {
    for (const page of frontPages) {
      for (let i = 0; i < page.lines.length; i++) {
        const text = cleanTextWhitespace(page.lines[i].text);
        const copyrightBy = /copyright\s*(?:©|\(c\))?\s*(?:19|20)\d{2}\s*(?:by\s+)?([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){1,3})/.exec(text);
        if (copyrightBy) {
          const cand = cleanAuthorCandidate(copyrightBy[1]);
          if (looksLikePersonName(cand) && !isJunkMetadataValue(cand)) {
            author = cand;
            break;
          }
        }
        const explicitBy = /^(?:written\s+by|authored\s+by|author\s*:|by\s+|लेखक\s*(?::|ः|-)?|مصنف\s*(?::|؛|-)?)\s*(.{3,60})$/i.exec(text);
        if (explicitBy) {
          const cand = cleanAuthorCandidate(explicitBy[1]);
          if (looksLikePersonName(cand) && !isJunkMetadataValue(cand) && cand !== title) {
            author = toTitleCaseIfFlat(cand);
            break;
          }
        }
      }
      if (author) break;
    }
  }

  return { title, author };
}

function mapMetadataLanguage(rawLang?: string | null): string | null {
  if (!rawLang) return null;
  const cleaned = cleanTextWhitespace(rawLang);
  if (!cleaned) return null;

  // Direct match against WORLD_LANGUAGES (case-insensitive)
  const lower = cleaned.toLowerCase();
  for (const lang of WORLD_LANGUAGES) {
    if (lang.toLowerCase() === lower) return lang;
  }
  if (lower === "chinese" || lower === "zh-cn" || lower === "zh-hans" || lower === "zh-tw") {
    return "Mandarin Chinese";
  }

  // ISO code prefix (e.g., "en-US" -> "en")
  const iso = lower.split(/[-_]/)[0];
  if (ISO_TO_WORLD_LANGUAGE[iso]) {
    return ISO_TO_WORLD_LANGUAGE[iso];
  }
  return null;
}

function countMatches(text: string, re: RegExp): number {
  const m = text.match(re);
  return m ? m.length : 0;
}

/**
 * Accurately detects document language from script Unicode ranges + stopword frequency,
 * verifying against metadata language (corrects wrong "en" metadata on Hindi/Urdu/Arabic PDFs).
 */
export function detectLanguage(
  text: string,
  metadataLang?: string | null,
  titleHint?: string | null,
): string {
  const sample = (text || "").slice(0, 8000);
  const metaMapped = mapMetadataLanguage(metadataLang);

  // Script character counts
  const devanagari = countMatches(sample, /[\u0900-\u097F]/g);
  const arabicScript = countMatches(sample, /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g);
  const bengali = countMatches(sample, /[\u0980-\u09FF]/g);
  const gurmukhi = countMatches(sample, /[\u0A00-\u0A7F]/g);
  const gujarati = countMatches(sample, /[\u0A80-\u0AFF]/g);
  const tamil = countMatches(sample, /[\u0B80-\u0BFF]/g);
  const telugu = countMatches(sample, /[\u0C00-\u0C7F]/g);
  const kannada = countMatches(sample, /[\u0C80-\u0CFF]/g);
  const hangul = countMatches(sample, /[\uAC00-\uD7AF]/g);
  const kana = countMatches(sample, /[\u3040-\u30FF]/g);
  const cjk = countMatches(sample, /[\u4E00-\u9FFF]/g);
  const cyrillic = countMatches(sample, /[\u0400-\u04FF]/g);
  const greek = countMatches(sample, /[\u0370-\u03FF]/g);
  const hebrew = countMatches(sample, /[\u0590-\u05FF]/g);
  const thai = countMatches(sample, /[\u0E00-\u0E7F]/g);
  const latin = countMatches(sample, /[A-Za-zÀ-ÖØ-öø-ÿ]/g);

  const nonLatinTotal =
    devanagari + arabicScript + bengali + gurmukhi + gujarati + tamil + telugu +
    kannada + hangul + kana + cjk + cyrillic + greek + hebrew + thai;

  // Dominant non-Latin script wins even if PDF software injected bogus "en" metadata
  if (nonLatinTotal >= 20 && nonLatinTotal >= latin * 0.25) {
    if (devanagari >= nonLatinTotal * 0.4) {
      if (metaMapped === "Marathi") return "Marathi";
      const marathiHits = countMatches(sample, /(?:आहे|आहेत|नाही|तुम्ही|माझ्या|मध्ये|करण्यात|त्यांनी|झाले)/g);
      return marathiHits >= 3 ? "Marathi" : "Hindi";
    }
    if (arabicScript >= nonLatinTotal * 0.4) {
      if (metaMapped === "Urdu" || metaMapped === "Farsi" || metaMapped === "Arabic") {
        return metaMapped;
      }
      // Distinguish Urdu vs Farsi vs Arabic
      const urduChars = countMatches(sample, /[ٹڈڑںہھیےگپچژ]/g);
      const urduWords = countMatches(sample, /(?:^|\s)(?:اور|ہے|ہیں|میں|سے|کو|کا|کی|کے|نہیں|تھا|تھی|کرتے|کرنا)(?=\s|$)/g);
      const farsiWords = countMatches(sample, /(?:^|\s)(?:است|این|برای|می|شود|های|یک|را|با|در)(?=\s|$)/g);
      if (urduWords >= 2 || (urduChars >= 4 && urduWords >= farsiWords)) return "Urdu";
      if (farsiWords >= 3) return "Farsi";
      return "Arabic";
    }
    if (bengali >= nonLatinTotal * 0.4) return "Bengali";
    if (gurmukhi >= nonLatinTotal * 0.4) return "Punjabi";
    if (gujarati >= nonLatinTotal * 0.4) return "Gujarati";
    if (tamil >= nonLatinTotal * 0.4) return "Tamil";
    if (telugu >= nonLatinTotal * 0.4) return "Telugu";
    if (kannada >= nonLatinTotal * 0.4) return "Kannada";
    if (hangul >= 15) return "Korean";
    if (kana >= 10) return "Japanese";
    if (cjk >= 15) return "Mandarin Chinese";
    if (cyrillic >= nonLatinTotal * 0.4) {
      if (metaMapped === "Ukrainian") return "Ukrainian";
      const ukrChars = countMatches(sample, /[єіїґЄІЇҐ]/g);
      return ukrChars >= 2 ? "Ukrainian" : "Russian";
    }
    if (greek >= nonLatinTotal * 0.4) return "Greek";
    if (hebrew >= nonLatinTotal * 0.4) return "Hebrew";
    if (thai >= nonLatinTotal * 0.4) return "Thai";
  }

  // If metadata explicitly specified a valid non-English language and text doesn't contradict it
  if (metaMapped && metaMapped !== "English" && VALID_LANGUAGES_SET.has(metaMapped)) {
    return metaMapped;
  }

  // Latin-script stopword frequency detection
  let latinBestScore = 0;
  let latinBestLang = "English";
  if (latin >= 30) {
    const lowerText = ` ${sample.toLowerCase()} `;
    const langStopwords: Array<{ lang: string; words: string[] }> = [
      { lang: "English", words: [" the ", " and ", " of ", " that ", " with ", " this ", " from ", " have ", " which ", " you "] },
      { lang: "Spanish", words: [" el ", " la ", " los ", " las ", " que ", " una ", " por ", " para ", " con ", " del "] },
      { lang: "French", words: [" le ", " la ", " les ", " des ", " une ", " dans ", " pour ", " avec ", " sur ", " est "] },
      { lang: "German", words: [" der ", " die ", " das ", " und ", " ist ", " ein ", " eine ", " mit ", " nicht ", " auf "] },
      { lang: "Portuguese", words: [" que ", " não ", " uma ", " para ", " com ", " por ", " dos ", " das ", " mais ", " como "] },
      { lang: "Italian", words: [" che ", " della ", " delle ", " una ", " per ", " con ", " sono ", " nel ", " gli ", " questo "] },
      { lang: "Indonesian", words: [" yang ", " dan ", " untuk ", " dengan ", " dari ", " dalam ", " tidak ", " pada ", " adalah ", " ini "] },
      { lang: "Turkish", words: [" bir ", " ve ", " bu ", " için ", " ile ", " olan ", " olarak ", " daha ", " gibi ", " ama "] },
      { lang: "Dutch", words: [" het ", " een ", " van ", " voor ", " met ", " dat ", "zijn", " niet ", " maar ", " naar "] },
    ];

    for (const entry of langStopwords) {
      let score = 0;
      for (const w of entry.words) {
        if (lowerText.includes(w)) {
          score += Math.min(4, lowerText.split(w).length - 1);
        }
      }
      if (score > latinBestScore) {
        latinBestScore = score;
        latinBestLang = entry.lang;
      }
    }
    if (latinBestScore >= 3) return latinBestLang;
  }

  // On scanned/image-only PDFs (or PDFs with only tiny watermark/header text and no real
  // Latin prose stopwords), infer Urdu/Arabic/Hindi/etc. from native script or transliterated
  // book title/filename instead of defaulting to English.
  if (nonLatinTotal < 20 && (latin < 30 || latinBestScore < 3) && titleHint) {
    const inferred = detectScriptLanguageFromTitle(titleHint);
    if (inferred) {
      if (inferred === "Sanskrit" && !VALID_LANGUAGES_SET.has("Sanskrit")) return "Hindi";
      if (VALID_LANGUAGES_SET.has(inferred)) return inferred;
    }
  }

  if (metaMapped && VALID_LANGUAGES_SET.has(metaMapped)) {
    return metaMapped;
  }

  return "English";
}

const CATEGORY_KEYWORDS: Partial<Record<BookCategory, string[]>> = {
  Technology: [
    "programming", "software", "javascript", "typescript", "python", "java", "coding",
    "developer", "algorithm", "algorithms", "database", "sql", "react", "cloud computing",
    "cybersecurity", "machine learning", "artificial intelligence", "deep learning", "neural network",
    "computer science", "linux", "web development", "api", "microservices", "devops",
  ],
  Science: [
    "physics", "chemistry", "biology", "quantum", "relativity", "astronomy", "astrophysics",
    "genetics", "evolution", "molecule", "thermodynamics", "mathematics", "calculus", "algebra",
    "geometry", "neuroscience", "scientific", "experiment", "hypothesis", "cosmology", "ecology",
    "विज्ञान", "भौतिकी", "रसायन", "سائنس",
  ],
  Business: [
    "business", "startup", "entrepreneur", "entrepreneurship", "marketing", "finance", "investing",
    "investment", "stock market", "economics", "management", "leadership", "strategy", "valuation",
    "accounting", "revenue", "profit", "venture capital", "negotiation", "corporate", "ecommerce",
  ],
  "Self-Help": [
    "self-help", "self help", "habits", "atomic habits", "mindset", "productivity", "procrastination",
    "mindfulness", "meditation", "emotional intelligence", "discipline", "focus", "happiness",
    "personal growth", "personal development", "time management", "confidence", "overthinking",
  ],
  Motivational: [
    "motivational", "motivation", "inspiration", "inspirational", "succeed", "success principles",
    "dream big", "never give up", "resilience", "winning", "greatness", "unstoppable",
    "प्रेरणा", "सफलता", "کامیابی",
  ],
  Education: [
    "textbook", "syllabus", "curriculum", "workbook", "exam", "examination", "study guide",
    "ncert", "upsc", "jee", "neet", "grammar", "vocabulary", "dictionary", "encyclopedia",
    "tutorial", "lecture notes", "academic", "classroom", "exercises", "solutions", "coursebook",
    "पाठ्यक्रम", "परीक्षा", "تعلیم",
  ],
  Biography: [
    "biography", "autobiography", "memoir", "life story", "letters of", "diaries of",
    "my experiments with truth", "born in", "childhood", "early life", "legacy", "portrait of",
    "जीवनी", "आत्मकथा", "سوانح",
  ],
  History: [
    "history", "historical", "civilization", "empire", "dynasty", "revolution", "world war",
    "ancient", "medieval", "colonial", "independence", "archaeology", "monarchy", "century",
    "इतिहास", "تاریخ", "مغل",
  ],
  Religion: [
    "religion", "spiritual", "spirituality", "quran", "qur'an", "hadith", "tafsir", "fiqh",
    "islamic", "islam", "prophet", "bible", "gospel", "christianity", "theology", "bhagavad gita",
    "vedas", "upanishad", "ramayana", "mahabharata", "hinduism", "buddhism", "dharma", "prayer",
    "सत्संग", "गीता", "قرآن", "حدیث", "اسلام", "دین",
  ],
  Poetry: [
    "poetry", "poems", "poem", "anthology", "sonnet", "sonnets", "verse", "stanza", "haiku",
    "ghazal", "shayari", "nazm", "kavita", "कविता", "शायरी", "شاعری", "غزل", "نظم",
  ],
  Health: [
    "health", "fitness", "nutrition", "diet", "wellness", "exercise", "workout", "medical",
    "medicine", "anatomy", "physiology", "mental health", "sleep", "yoga", "ayurveda",
    "disease", "therapy", "cardiovascular", "healing", "स्वास्थ्य", "صحت",
  ],
  Cooking: [
    "cooking", "cookbook", "recipe", "recipes", "baking", "culinary", "kitchen", "ingredients",
    "tablespoon", "teaspoon", "cuisine", "dessert", "chef", "roast", "simmer", "preheat oven",
    "व्यंजन", "रसोई", "پکوان",
  ],
  Travel: [
    "travel", "travelogue", "itinerary", "backpacking", "expedition", "voyage", "tourism",
    "lonely planet", "destination", "passport", "sightseeing", "wandering", "road trip",
  ],
  Comic: [
    "comic", "comics", "manga", "graphic novel", "superhero", "cartoon", "strip", "anime",
  ],
  Art: [
    "painting", "drawing", "sketching", "sculpture", "architecture", "photography", "design",
    "typography", "illustration", "color theory", "art history", "renaissance", "calligraphy",
  ],
  Fiction: [
    "novel", "fiction", "story", "stories", "short stories", "fantasy", "mystery", "thriller",
    "romance", "detective", "sci-fi", "science fiction", "adventure", "kingdom", "wizard",
    "chapter one", "protagonist", "tale", "fable", "कहानी", "उपन्यास", "ناول", "افسانہ", "کہانی",
  ],
};

/**
 * Classifies a book into one of BOOK_CATEGORIES using weighted keyword evidence
 * across embedded subjects, title, description, and opening sample text.
 */
export function detectCategory(params: {
  title?: string;
  description?: string;
  subjects?: string[];
  sampleText?: string;
}): BookCategory {
  const subjectsText = (params.subjects || []).join(" ").toLowerCase();
  const titleText = (params.title || "").toLowerCase();
  const descText = (params.description || "").toLowerCase();
  const sampleText = (params.sampleText || "").slice(0, 6000).toLowerCase();

  const scores = new Map<BookCategory, number>();
  for (const cat of BOOK_CATEGORIES) scores.set(cat, 0);

  for (const cat of BOOK_CATEGORIES) {
    const keywords = CATEGORY_KEYWORDS[cat] || [];
    let score = 0;

    // Exact category name in subjects or title gets strong boost
    if (subjectsText.includes(cat.toLowerCase())) score += 12;
    if (titleText.includes(cat.toLowerCase())) score += 8;

    for (const kw of keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Use word boundary for ASCII terms, direct substring for non-ASCII scripts
      const isAscii = Array.from(kw).every((ch) => ch.charCodeAt(0) <= 127);
      const re = isAscii ? new RegExp(`\\b${escaped}\\b`, "gi") : new RegExp(escaped, "gi");

      if (subjectsText && re.test(subjectsText)) score += 6;
      re.lastIndex = 0;
      if (titleText && re.test(titleText)) score += 5;
      re.lastIndex = 0;
      if (descText && re.test(descText)) score += 3;
      re.lastIndex = 0;
      if (sampleText) {
        const matches = sampleText.match(re);
        if (matches && matches.length > 0) {
          score += Math.min(4, matches.length) * 1.5;
        }
      }
    }

    scores.set(cat, score);
  }

  let bestCat: BookCategory = "Fiction";
  let bestScore = 0;
  for (const cat of BOOK_CATEGORIES) {
    const s = scores.get(cat) ?? 0;
    if (s > bestScore) {
      bestScore = s;
      bestCat = cat;
    }
  }

  return bestScore > 0 ? bestCat : "Fiction";
}

const BOILERPLATE_PARA_RE =
  /^(copyright\s*(?:©|\(c\))?|all rights reserved|isbn\b|issn\b|lccn\b|oclc\b|doi\s*:|library of congress|printed in|first edition|first published|published(?:\s+(?:in|by|on))?\s*[:\d]|source\s*:|illustrator\s*:|edition\s*:|editor\s*:|translated\s+by\s*:|typeset\s+in|cover\s+design|table of contents|contents$|page\s+\d+$|\d+\s*$)/i;

const DOWNLOAD_WATERMARK_RE =
  /(?:this\s+(?:e-?)?book\s+(?:has\s+been|was)\s+downloaded\s+from\s+\S+\s*\.?|you\s+(?:can\s+)?find\s+many\s+more\s+(?:public\s+domain|free)\s+(?:e-?)?books\s+(?:in|on|at)\s+our\s+website\s*\.?|downloaded\s+from\s+(?:https?:\/\/|www\.)\S+\s*\.?|for\s+more\s+free\s+(?:e-?)?books?\s+visit\s+\S+\s*\.?)/gi;

const THIRD_PARTY_ARCHIVE_RE =
  /\b(?:aliceandbooks|gutenberg(?:\.org|\.net)?|standard\s*ebooks|wikisource|manybooks|feedbooks|planet\s*ebook|oceanofpdf|z-?lib(?:rary)?|pdfdrive|archive\.org|internet\s+archive|libgen|anna'?s\s+archive|loyal\s*books|global\s*grey)\b/i;

const COPYRIGHT_OR_COLOPHON_ANYWHERE_RE =
  /(?:\bisbn[\s:-]*(?:97[89][\s-]?)?[\dxX-]{9,}\b|all\s+rights\s+reserved|copyright\s*©|library\s+of\s+congress|cataloging-in-publication|project\s+gutenberg\s+license|public\s+domain\s+in\s+the\s+usa|प्रकाशक\s*की\s*पूर्व\s*अनुमति|सर्वाधिकार\s*सुरक्षित|प्रथम\s*संस्करण|पुनर्मुद्रण|फोटोप्रतिलिपि|संस्करण|पूरक\s*पुस्तक|राष्ट्रीय\s*शैक्षिक\s*अनुसंधान|जملہ\s*حقوق\s*محفوظ|اشاعت\s*اول|پہلا\s*ایڈیشن|جميع\s*الحقوق\s*محفوظة)/i;

const COLLAPSED_COLOPHON_LABEL_RE =
  /(?:PUBLISHED(?:IN|BY|ON)?:|SOURCE:|ILLUSTRATOR:|EDITION:|ISBN:|COPYRIGHT©|ALLRIGHTSRESERVED|PROJECTGUTENBERG|STANDARDEBOOKS|WIKISOURCE|ALICEANDBOOKS|PUBLICDOMAINBOOKS)/i;

const TOFU_GLYPH_RE = /[\uFFFD\u25CC\u2370\u25A0\u25A1\u25AF\u25FB-\u25FE]/;

/**
 * Repairs split PDF ligatures ("fi nd" -> "find", "fi rst" -> "first", "of fi ce" -> "office"),
 * normalizes Unicode ligatures/PUA symbols, and tightens stray spaces before punctuation.
 */
export function repairPdfDescriptionArtifacts(input: string): string {
  if (!input) return "";
  let text = normalizeReaderText(input);
  // 1) Join 3-part splits first ("di ffi cult" -> "difficult", "e ff ect" -> "effect")
  text = text.replace(/\b([A-Za-z]+)\s+(ffi|ffl|ff)\s+([a-z]+)/g, "$1$2$3");
  // 2) Join unambiguously broken PDF ligatures ("fi nd" -> "find", "fi rst" -> "first",
  //    skipping hyphenated terms like "wi-fi" / "sci-fi")
  text = text.replace(/(?<![-\w])(ffi|ffl)\s+([a-z]+)/g, "$1$2");
  text = text.replace(/(?<![-\w])(fi|fl)\s+([a-z]+)/g, "$1$2");
  // 3) Join remaining mid-word ffi/ffl stems ("di fficult" -> "difficult")
  text = text.replace(/\b([A-Za-z]+)\s+(ffi|ffl)([a-z]+)\b/g, "$1$2$3");
  // 4) Join known safe split "of fice" / "e fect" / "dif ferent" stems
  text = text.replace(
    /\b(of|o|af|a|ef|e|dif|di|suf|su|be|co|con|de|in|per|re|un|pro|trans)\s+(fice|fices|ficial|ficially|ficer|ficers|fer|fers|fered|fering|fere|ferent|fect|fects|fected|fective|ficiency|ficient|fine|fined|fines|finite|finitely|figure|figures|figured|firm|firms|firmed|flict|flicts|fluence|fluent|flux|fold|flect|flected|flection)\b/gi,
    "$1$2"
  );
  // Fix space before sentence punctuation (e.g. "www.site.com ." -> "www.site.com.")
  text = text.replace(/\s+([.,;:!?])/g, "$1");
  return cleanTextWhitespace(text);
}

/**
 * Returns true when a block is predominantly letter-spaced characters
 * (e.g. "B L A C K  B E A U T Y" or "P U B L I S H E D : 1 8 7 7").
 */
export function isLetterSpacedText(text: string): boolean {
  const tokens = cleanTextWhitespace(text).split(/\s+/).filter(Boolean);
  if (tokens.length < 4) return false;
  let alphaTokens = 0;
  let singleLetterTokens = 0;
  for (const tok of tokens) {
    const letters = tok.replace(/[^A-Za-z]/g, "");
    if (!letters) continue;
    alphaTokens += 1;
    if (letters.length === 1) singleLetterTokens += 1;
  }
  return alphaTokens >= 4 && singleLetterTokens / alphaTokens >= 0.6;
}

/**
 * Strips leading letter-spaced ALL-CAPS cover/chapter headings glued onto real prose
 * (e.g. "I M Y E A R L Y H O M E The first place..." -> "The first place...").
 */
function stripLeadingSpacedHeading(text: string): string {
  const trimmed = cleanTextWhitespace(text);
  // Match a prefix of >= 4 single-uppercase-letter tokens (allowing digits/punctuation)
  // immediately followed by normal mixed-case prose starting with a 2+ letter word.
  const match =
    /^(?:[‘'"“]?[A-Z](?:['’]?[A-Z])?[.,:'’-]?|\d+|[.,:'’-])(?:\s+(?:[A-Z](?:['’]?[A-Z])?[.,:'’-]?|\d+|[.,:'’-])){3,}\s+(?=(?:[A-Z][a-z]{1,}|[a-z]{2,})\b)/.exec(
      trimmed
    );
  if (!match) return trimmed;
  return trimmed.slice(match[0].length).trim();
}

function stripDownloadWatermarks(text: string): string {
  return cleanTextWhitespace(text.replace(DOWNLOAD_WATERMARK_RE, " "));
}

function hasExcessiveFragmentedDevanagari(text: string): boolean {
  const devChars = text.match(/[\u0900-\u097F]/g)?.length ?? 0;
  if (devChars < 12) return false;
  const devTokens = text
    .split(/\s+/)
    .filter((tok) => /[\u0900-\u097F]/.test(tok));
  if (devTokens.length < 5) return false;
  let fragmentCount = 0;
  for (const tok of devTokens) {
    const clean = tok.replace(/[.,;:!?।॥"'()[\]]/g, "");
    if (!clean) continue;
    // Single isolated Devanagari consonant (with optional halant) or stray combining mark
    if (/^[\u0915-\u0939]\u094D?$/.test(clean) || /^[\u0900-\u0903\u093A-\u094F]/.test(clean)) {
      fragmentCount += 1;
    }
  }
  return fragmentCount >= 3 && fragmentCount / devTokens.length >= 0.2;
}

function isColophonOrSiteBoilerplate(text: string): boolean {
  if (!text) return true;
  if (BOILERPLATE_PARA_RE.test(text)) return true;
  if (THIRD_PARTY_ARCHIVE_RE.test(text)) return true;
  if (COPYRIGHT_OR_COLOPHON_ANYWHERE_RE.test(text)) return true;
  const collapsed = text.replace(/\s+/g, "").toUpperCase();
  if (COLLAPSED_COLOPHON_LABEL_RE.test(collapsed)) return true;
  if (isLetterSpacedText(text)) return true;
  return false;
}

function isBrokenDescriptionText(text: string): boolean {
  if (!text) return true;
  if (TOFU_GLYPH_RE.test(text)) return true;
  if (glyphDamageRatio(text) > 0.03) return true;
  if (devanagariLooksBroken(text)) return true;
  if (assessIndicScriptCorruption(text).corrupted) return true;
  if (hasExcessiveFragmentedDevanagari(text)) return true;
  if (isLetterSpacedText(text)) return true;
  if (isGarbageLine(text)) return true;
  return false;
}

function cleanDescriptionCandidateParagraph(raw: string): string {
  let cleaned = repairPdfDescriptionArtifacts(raw);
  if (!cleaned) return "";
  // Drop lines containing spaced-out colophon labels or archive watermarks even if mixed in
  cleaned = stripDownloadWatermarks(cleaned);
  cleaned = stripLeadingSpacedHeading(cleaned);
  cleaned = cleanTextWhitespace(cleaned);
  return cleaned;
}

function isUsableProseParagraph(p: string, title: string, author: string): boolean {
  if (p.length < 45) return false;
  if (isColophonOrSiteBoilerplate(p)) return false;
  if (/\.{4,}\s*\d+/.test(p)) return false; // TOC dot leaders "Chapter 1 ..... 12"
  if (/(?:https?:\/\/|www\.)\S+/i.test(p) && p.length < 130) return false;
  if (isBrokenDescriptionText(p)) return false;

  // Reject bare title/author/metadata repetition with no real prose content
  let remainder = p.toLowerCase();
  for (const skip of [title, author]) {
    const cleanSkip = cleanTextWhitespace(skip || "").toLowerCase();
    if (cleanSkip.length >= 3 && !/^unknown(\s+author)?$/.test(cleanSkip)) {
      remainder = remainder.split(cleanSkip).join(" ");
    }
  }
  remainder = remainder.replace(/[\d\s.,:;'"“”‘’()[\]—–\-/]+/g, " ").trim();
  if (remainder.length < 28) return false;

  return true;
}

function extractCleanDescriptionParagraphs(rawText: string, title: string, author: string): string[] {
  const normalizedRaw = (rawText || "").replace(/\r\n/g, "\n");
  if (!normalizedRaw.trim()) return [];

  // Prefer explicit "About the Book / Synopsis / Preface / Introduction / Overview" section
  const introSection =
    /(?:about the book|synopsis|book description|preface|introduction|overview)\s*[:\n]+([\s\S]{60,1800})/i.exec(
      normalizedRaw
    );
  const candidatePool = introSection ? introSection[1] : normalizedRaw;

  const tryParagraphs = (blocks: string[]) =>
    blocks
      .map((block) => cleanDescriptionCandidateParagraph(block))
      .filter((p) => isUsableProseParagraph(p, title, author));

  // Pass 1: natural paragraph breaks
  const naturalBlocks = candidatePool.split(/\n{2,}|(?<=[.!?।۔])\s{2,}/);
  const naturalGood = tryParagraphs(naturalBlocks);
  if (naturalGood.length > 0) return naturalGood;

  // Pass 2: line-by-line filter + re-join (handles PDFs where cover/colophon/watermark
  // lines are separated by single newlines right above real opening prose)
  const cleanLines: string[] = [];
  for (const rawLine of candidatePool.split(/\n+/)) {
    const line = cleanDescriptionCandidateParagraph(rawLine);
    if (!line) continue;
    if (isColophonOrSiteBoilerplate(line)) continue;
    if (/\.{4,}\s*\d+/.test(line)) continue;
    if (/(?:https?:\/\/|www\.)\S+/i.test(line)) continue;
    if (isBrokenDescriptionText(line)) continue;
    cleanLines.push(line);
  }
  if (cleanLines.length === 0) return [];
  const joined = cleanTextWhitespace(cleanLines.join(" "));
  return isUsableProseParagraph(joined, title, author) ? [joined] : [];
}

/**
 * Returns true if sample text yields at least one clean, readable prose paragraph
 * (used by PDF analyzer to decide whether to scan past front-matter pages).
 */
export function hasReadableDescriptionProse(params: {
  sampleText: string;
  title: string;
  author: string;
}): boolean {
  return extractCleanDescriptionParagraphs(params.sampleText, params.title, params.author).length > 0;
}

/**
 * Builds a clean, accurate description from embedded synopsis/back-cover metadata
 * or actual opening paragraphs of the book (never inventing plot claims or leaking
 * cover/colophon/download-site/garbled-font noise).
 */
export function buildAutoDescription(params: {
  embeddedDesc?: string;
  title: string;
  author: string;
  sampleText: string;
  pages?: number;
  language: string;
  category: string;
}): string {
  const displayTitle = formatDisplayTitle(params.title || "Untitled Book");
  const rawAuthor = cleanTextWhitespace(params.author || "");
  const hasKnownAuthor =
    rawAuthor.length > 0 &&
    !/^(unknown(\s+author)?|n\/?a|none|anonymous)$/i.test(rawAuthor);

  if (params.embeddedDesc) {
    const cleanedEmbedded = cleanDescriptionCandidateParagraph(stripHtmlTags(params.embeddedDesc));
    if (
      cleanedEmbedded.length >= 35 &&
      !isJunkMetadataValue(cleanedEmbedded) &&
      !isColophonOrSiteBoilerplate(cleanedEmbedded) &&
      !isBrokenDescriptionText(cleanedEmbedded)
    ) {
      return cleanedEmbedded.slice(0, 600);
    }
  }

  const paragraphs = extractCleanDescriptionParagraphs(
    params.sampleText,
    displayTitle,
    hasKnownAuthor ? rawAuthor : ""
  );

  if (paragraphs.length > 0) {
    let combined = "";
    for (const para of paragraphs) {
      if (combined.length >= 360) break;
      combined = combined ? `${combined}\n\n${para}` : para;
    }
    if (combined.length > 550) {
      const cut = combined.slice(0, 540);
      const lastPunct = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("। "), cut.lastIndexOf("۔ "));
      combined = lastPunct > 180 ? cut.slice(0, lastPunct + 1) : `${cut.trim()}...`;
    }
    return combined;
  }

  // Honest factual fallback when document is scanned/image-only or has only cover/broken font text
  const parts: string[] = [displayTitle];
  if (hasKnownAuthor) parts.push(`by ${rawAuthor}`);
  const metaDetails: string[] = [params.category, params.language];
  if (params.pages && params.pages > 0) metaDetails.push(`${params.pages} pages`);
  return `${parts.join(" ")} (${metaDetails.join(" • ")}).`;
}

export interface BulkValidationResult {
  accepted: File[];
  rejectedReasons: string[];
  cappedCount: number;
}

/**
 * Enforces single (1) vs bulk (max 20) rules, extension checks, size limit, and intra-batch filename+size dedupe.
 */
export function validateBulkFileSelection(
  existingFiles: Array<{ name: string; size: number }>,
  incomingFiles: File[],
  maxBooks = MAX_BULK_BOOKS,
): BulkValidationResult {
  const accepted: File[] = [];
  const rejectedReasons: string[] = [];
  let cappedCount = 0;

  const seenKeys = new Set(existingFiles.map((f) => `${f.name.toLowerCase()}::${f.size}`));

  for (const file of incomingFiles) {
    if (!isSupportedBookUploadFile(file)) {
      rejectedReasons.push(`${file.name}: ${PDF_ONLY_UPLOAD_MESSAGE}`);
      continue;
    }
    if (file.size === 0) {
      rejectedReasons.push(`${file.name}: file is empty`);
      continue;
    }
    if (file.size > MAX_BOOK_FILE_SIZE_BYTES) {
      rejectedReasons.push(`${file.name}: exceeds 100 MB limit`);
      continue;
    }

    const dedupeKey = `${file.name.toLowerCase()}::${file.size}`;
    if (seenKeys.has(dedupeKey)) {
      rejectedReasons.push(`${file.name}: already in upload queue`);
      continue;
    }

    if (existingFiles.length + accepted.length >= maxBooks) {
      cappedCount += 1;
      continue;
    }

    seenKeys.add(dedupeKey);
    accepted.push(file);
  }

  if (cappedCount > 0) {
    rejectedReasons.push(`Maximum ${maxBooks} books allowed per bulk upload (${cappedCount} extra file${cappedCount === 1 ? "" : "s"} skipped).`);
  }

  return { accepted, rejectedReasons, cappedCount };
}
