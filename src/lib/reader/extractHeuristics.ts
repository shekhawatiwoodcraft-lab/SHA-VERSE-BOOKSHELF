import type { Block } from "./types";
import { isBoilerplate, isGarbageLine } from "./quality";
import { isHiddenMetadata, normalizeReaderText } from "./sanitize";
import { reconcileRunsWithBlockText } from "./integrity";

export interface InferOcrLanguageInput {
  ocrLanguage?: string;
  metadataLanguage?: string;
  title?: string;
  author?: string;
  sampleTexts?: string[];
}

export type ScriptTitleLanguage =
  | "Hindi"
  | "Urdu"
  | "Arabic"
  | "Bengali"
  | "Punjabi"
  | "Gujarati"
  | "Tamil"
  | "Telugu"
  | "Marathi"
  | "Farsi"
  | "Sanskrit";

const URDU_TRANSLIT_TITLE_RE =
  /\b(?:urdu|takmeel|hajah|haajah|faizan|faizane|seerat|seerah|sirat|fatawa|fatwa|hadees|bahar|shariat|sawaneh|khwab|khwaab|malfuzat|naat|hamd|ghazal|shayari|diwan|deewan|kulliyat|rubaiyat|masnavi|dastan|afsana|tazkira|maqamat|bayan|bayaan|namaz|jannat|aqeedah|aqidah|tareekh|majmua|khulasa|maktubat|kashf|sunnat|islami|kitaab|risala|masail|muqaddama|nazm|shairi)\b/i;

const ARABIC_TRANSLIT_TITLE_RE =
  /\b(?:arabic|arabi|quran|qur'an|tafsir|tafseer|hadith|sahih|bukhari|tirmidhi|fiqh|ahkam|sharh|shuruh|kitab|tarikh|ihya|hidaya|hidayah|sunnah|tasawwuf|tasawuf)\b/i;

const HINDI_TRANSLIT_TITLE_RE =
  /\b(?:hindi|kahani|kahaniyan|katha|upanyas|kavita|kavy|gita|geeta|bhagavad|puran|purana|ramayan|ramayana|mahabharat|mahabharata|charitra|itihas|sahitya|vyakaran|pustak|granth|premchand|godan|gaban|suno|nibandh|dohe|gadya|padya|pathshala|shiksha)\b/i;

const SANSKRIT_TRANSLIT_TITLE_RE = /\b(?:sanskrit|upanishad|vedas?|shloka|stotram?|ashtakam?)\b/i;

function normalizeTitleForMatching(raw: string): string {
  return (raw || "")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Detect likely language from a book's title/author/filename — supporting native
 * scripts, explicit language words, and transliterated Urdu/Arabic/Hindi/Sanskrit titles
 * (crucial for scanned PDFs that contain zero embedded text layer).
 */
export function detectScriptLanguageFromTitle(rawText?: string | null): ScriptTitleLanguage | null {
  const raw = (rawText || "").trim();
  if (!raw) return null;

  if (/[\u0900-\u097F]/.test(raw)) {
    return /\b(?:marathi)\b/i.test(raw) ? "Marathi" : "Hindi";
  }
  if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(raw)) {
    return /[ٹڈڑںےہھچپژگ]/.test(raw) ? "Urdu" : "Arabic";
  }
  if (/[\u0980-\u09FF]/.test(raw)) return "Bengali";
  if (/[\u0A00-\u0A7F]/.test(raw)) return "Punjabi";
  if (/[\u0A80-\u0AFF]/.test(raw)) return "Gujarati";
  if (/[\u0B80-\u0BFF]/.test(raw)) return "Tamil";
  if (/[\u0C00-\u0C7F]/.test(raw)) return "Telugu";

  const normalized = normalizeTitleForMatching(raw);
  if (!normalized) return null;

  if (/\b(?:devanagari|hindi)\b/i.test(normalized)) return "Hindi";
  if (/\b(?:marathi)\b/i.test(normalized)) return "Marathi";
  if (/\b(?:bengali|bangla)\b/i.test(normalized)) return "Bengali";
  if (/\b(?:punjabi|gurmukhi)\b/i.test(normalized)) return "Punjabi";
  if (/\b(?:gujarati)\b/i.test(normalized)) return "Gujarati";
  if (/\b(?:tamil)\b/i.test(normalized)) return "Tamil";
  if (/\b(?:telugu)\b/i.test(normalized)) return "Telugu";
  if (/\b(?:farsi|persian)\b/i.test(normalized)) return "Farsi";
  if (/\b(?:urdu)\b/i.test(normalized)) return "Urdu";

  // Check Urdu/South-Asian Islamic titles first (e.g. "TAKMEEL_UL_HAJAH_VOL_01" -> Urdu Nastaliq)
  if (URDU_TRANSLIT_TITLE_RE.test(normalized)) return "Urdu";
  // Classical Arabic/Islamic compound titles with "ul"/"al" connectors (e.g. "Sahih ul Bukhari", "Kitab ul Tawheed")
  if (ARABIC_TRANSLIT_TITLE_RE.test(normalized)) {
    return /\bul\b/i.test(normalized) ? "Urdu" : "Arabic";
  }
  if (/\b(?:al|ul)\s+[a-z]{4,}\b/i.test(normalized) && /\b(?:vol|volume|part|jild|juz)\b/i.test(normalized)) {
    return "Urdu";
  }
  if (SANSKRIT_TRANSLIT_TITLE_RE.test(normalized)) return "Sanskrit";
  if (HINDI_TRANSLIT_TITLE_RE.test(normalized)) return "Hindi";

  return null;
}

function mapTitleLanguageToOcrCode(lang: ScriptTitleLanguage): string {
  switch (lang) {
    case "Hindi":
      return "hin+eng";
    case "Marathi":
      return "mar+eng";
    case "Sanskrit":
      return "san+eng";
    case "Urdu":
      return "urd+eng";
    case "Arabic":
      return "ara+eng";
    case "Farsi":
      return "urd+eng";
    case "Bengali":
      return "ben+eng";
    case "Punjabi":
      return "pan+eng";
    case "Gujarati":
      return "guj+eng";
    case "Tamil":
      return "tam+eng";
    case "Telugu":
      return "tel+eng";
  }
}

/** Fallback OCR script order when an untagged scanned PDF yields zero usable English text. */
export function getAlternateOcrLanguages(primaryLang: string): string[] {
  const base = (primaryLang || "eng").toLowerCase().split("+")[0];
  if (base === "eng") return ["urd+eng", "hin+eng", "ara+eng"];
  if (base === "urd") return ["ara+eng"];
  if (base === "ara") return ["urd+eng"];
  return [];
}

/**
 * Choose a clean OCR language string based on explicit user option, PDF metadata,
 * sampled text layers across the book, and title/author hints (including transliterated titles).
 * Avoids forcing multi-script "eng+hin" on Latin/English books where Tesseract
 * hallucinates Devanagari particles out of scanned paper grain, while ensuring scanned
 * Urdu/Arabic/Hindi books are not misclassified as English.
 */
export function inferBookOcrLanguage({
  ocrLanguage,
  metadataLanguage,
  title,
  author,
  sampleTexts = [],
}: InferOcrLanguageInput): string {
  const explicit = (ocrLanguage || "").trim();
  if (explicit && !/^(auto|und|unknown|default)$/i.test(explicit)) {
    return explicit;
  }

  const joinedSamples = sampleTexts.join(" ");
  const sampleDevanagari = joinedSamples.match(/[\u0900-\u097F]/g)?.length ?? 0;
  const sampleRtl = joinedSamples.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g)?.length ?? 0;
  const sampleBengali = joinedSamples.match(/[\u0980-\u09FF]/g)?.length ?? 0;
  const sampleGurmukhi = joinedSamples.match(/[\u0A00-\u0A7F]/g)?.length ?? 0;
  const sampleGujarati = joinedSamples.match(/[\u0A80-\u0AFF]/g)?.length ?? 0;
  const sampleTamil = joinedSamples.match(/[\u0B80-\u0BFF]/g)?.length ?? 0;
  const sampleTelugu = joinedSamples.match(/[\u0C00-\u0C7F]/g)?.length ?? 0;
  const sampleLatin = joinedSamples.match(/[A-Za-zÀ-ÿ]/g)?.length ?? 0;
  const hasRealSampleText =
    sampleDevanagari >= 6 ||
    sampleRtl >= 6 ||
    sampleBengali >= 6 ||
    sampleGurmukhi >= 6 ||
    sampleGujarati >= 6 ||
    sampleTamil >= 6 ||
    sampleTelugu >= 6 ||
    sampleLatin >= 20;

  const meta = (metadataLanguage || "").trim().toLowerCase();
  const baseMeta = meta ? meta.split(/[-_]/)[0] : "";
  const isGenericMetaEnglish = baseMeta === "en" || baseMeta === "eng" || baseMeta === "english";

  // Explicit non-English metadata always wins
  if (meta && !/^(auto|und|unknown|default)$/i.test(meta) && !isGenericMetaEnglish) {
    if (baseMeta === "hi" || baseMeta === "hin" || baseMeta === "hindi") return "hin+eng";
    if (baseMeta === "ur" || baseMeta === "urd" || baseMeta === "urdu") return "urd+eng";
    if (baseMeta === "ar" || baseMeta === "ara" || baseMeta === "arabic") return "ara+eng";
    if (baseMeta === "mr" || baseMeta === "mar" || baseMeta === "marathi") return "mar+eng";
    if (baseMeta === "bn" || baseMeta === "ben" || baseMeta === "bengali") return "ben+eng";
    if (baseMeta === "pa" || baseMeta === "pan" || baseMeta === "punjabi") return "pan+eng";
    if (baseMeta === "gu" || baseMeta === "guj" || baseMeta === "gujarati") return "guj+eng";
    if (baseMeta === "ta" || baseMeta === "tam" || baseMeta === "tamil") return "tam+eng";
    if (baseMeta === "te" || baseMeta === "tel" || baseMeta === "telugu") return "tel+eng";
    if (baseMeta === "sa" || baseMeta === "san" || baseMeta === "sanskrit") return "san+eng";
    return meta;
  }

  // Real extracted script samples override generic/missing English metadata
  if (sampleDevanagari >= 6) return "hin+eng";
  if (sampleRtl >= 6) {
    return /[ٹڈڑںےہھچپژگ]/.test(joinedSamples) ? "urd+eng" : "ara+eng";
  }
  if (sampleBengali >= 6) return "ben+eng";
  if (sampleGurmukhi >= 6) return "pan+eng";
  if (sampleGujarati >= 6) return "guj+eng";
  if (sampleTamil >= 6) return "tam+eng";
  if (sampleTelugu >= 6) return "tel+eng";
  if (sampleLatin >= 20) return "eng";

  // On scanned PDFs with NO embedded text, check native & transliterated title/author hints
  // even if DB/auto-detector defaulted metadataLanguage to generic "English".
  const titleHint = detectScriptLanguageFromTitle(`${title || ""} ${author || ""}`);
  if (titleHint && !hasRealSampleText) {
    return mapTitleLanguageToOcrCode(titleHint);
  }

  if (isGenericMetaEnglish) return "eng";

  // Default cleanly to English for Latin-titled / untagged scans so speckles don't invent Hindi glyphs
  return "eng";
}

export interface PageImageFilterInput {
  hasUsableText: boolean;
  hasInvisibleOcrText: boolean;
  pageWidth: number;
  pageHeight: number;
  paintedWidth: number;
  paintedHeight: number;
  rawWidth: number;
  rawHeight: number;
}

/**
 * Determine whether an image XObject extracted from a PDF page is actually a
 * full-page background scan / MRC scan layer behind OCR text rather than an
 * inline figure/diagram.
 */
export function shouldSkipExtractedPageImage({
  hasUsableText,
  hasInvisibleOcrText,
  pageWidth,
  pageHeight,
  paintedWidth,
  paintedHeight,
  rawWidth,
  rawHeight,
}: PageImageFilterInput): boolean {
  if (!hasUsableText) return false;

  const safePageW = Math.max(1, pageWidth);
  const safePageH = Math.max(1, pageHeight);
  const paintedAreaRatio =
    paintedWidth > 0 && paintedHeight > 0
      ? (paintedWidth * paintedHeight) / (safePageW * safePageH)
      : 0;

  // PDFs with invisible OCR text (TextRenderingMode === 3) draw the page scan behind text
  if (hasInvisibleOcrText && (paintedAreaRatio === 0 || paintedAreaRatio >= 0.25)) {
    return true;
  }

  // Full-page or near-full-page background scan behind extracted digital text
  // (0.72 keeps genuine large textbook diagrams & charts covering 45%–70% of a page)
  if (paintedAreaRatio >= 0.72) return true;
  if (paintedWidth >= safePageW * 0.78 && paintedHeight >= safePageH * 0.72) return true;

  // Fallback when CTM transform was unavailable/identity while raw image matches page scan proportions
  if (
    paintedAreaRatio === 0 &&
    rawWidth >= 450 &&
    rawHeight >= 600 &&
    rawHeight / Math.max(1, rawWidth) >= 1.15
  ) {
    return true;
  }

  return false;
}

/**
 * Returns true when an RGBA page image's interior (ignoring outer 12% binding/shadow
 * margins) has virtually no contrast or ink strokes — e.g. blank yellowed flyleafs
 * or endpapers in Archive.org scanned books.
 */
export function isMostlyBlankPageRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): boolean {
  if (width < 32 || height < 32 || rgba.length < width * height * 4) return false;
  const x0 = Math.floor(width * 0.12);
  const x1 = Math.ceil(width * 0.88);
  const y0 = Math.floor(height * 0.12);
  const y1 = Math.ceil(height * 0.88);
  const stepX = Math.max(1, Math.floor((x1 - x0) / 96));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 128));

  const samples: number[] = [];
  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const idx = (y * width + x) * 4;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      samples.push(lum);
    }
  }
  if (samples.length < 24) return false;

  const sorted = [...samples].sort((a, b) => a - b);
  const p5 = sorted[Math.floor(sorted.length * 0.05)];
  const p50 = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];

  let distinctInkCount = 0;
  for (const lum of samples) {
    if (Math.abs(lum - p50) >= 30) distinctInkCount += 1;
  }

  return p95 - p5 < 34 && distinctInkCount / samples.length < 0.002;
}

/**
 * Defensive filter applied before rendering flowing blocks:
 * drops OCR garbage lines, hidden metadata, and redundant fullPage scan images
 * on any page that already has >= 40 characters of readable extracted prose.
 */
export function sanitizeAndFilterFlowingBlocks(rawBlocks: Block[]): Block[] {
  const proseCharsByPage = new Map<number, number>();
  for (const block of rawBlocks) {
    let chars = 0;
    if (block.type === "paragraph" || block.type === "heading") {
      const clean = normalizeReaderText(block.text);
      if (clean && !isHiddenMetadata(clean) && !isBoilerplate(clean) && !isGarbageLine(clean)) {
        chars = clean.length;
      }
    } else if (block.type === "list") {
      chars = block.items.join(" ").trim().length;
    } else if (block.type === "table") {
      chars = block.rows.flat().join(" ").trim().length;
    }
    if (chars > 0) {
      proseCharsByPage.set(block.page, (proseCharsByPage.get(block.page) ?? 0) + chars);
    }
  }

  const out: Block[] = [];
  for (const raw of rawBlocks) {
    if (raw.type === "paragraph" || raw.type === "heading") {
      const text = normalizeReaderText(raw.text);
      if (!text || isHiddenMetadata(text) || isBoilerplate(text) || isGarbageLine(text)) continue;
      const reconciled = reconcileRunsWithBlockText(text, raw.runs);
      out.push({
        ...raw,
        text,
        ...(reconciled.runs ? { runs: reconciled.runs } : { runs: undefined }),
      });
    } else if (
      raw.type === "image" &&
      raw.fullPage &&
      (proseCharsByPage.get(raw.page) ?? 0) >= 40
    ) {
      continue;
    } else {
      out.push(raw);
    }
  }
  return out;
}

export const UI_YIELD_BUDGET_MS = 24;

/**
 * Decide whether the page extraction loop should yield control to the browser UI thread.
 * Yields immediately after Page 1 so first paint arrives fast, then yields only once
 * the per-frame time budget is reached to avoid wasting ~16ms per fast digital page.
 */
export function shouldYieldToUi(
  pageNumber: number,
  elapsedSinceLastYieldMs: number,
  budgetMs = UI_YIELD_BUDGET_MS,
): boolean {
  if (pageNumber <= 1) return true;
  return elapsedSinceLastYieldMs >= budgetMs;
}

