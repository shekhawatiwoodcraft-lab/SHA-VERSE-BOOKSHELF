import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  FLOW_ALGORITHM_VERSION,
  SEMANTIC_SCHEMA_VERSION,
  type Block,
  type Chapter,
  type Direction,
  type ExtractionQualityReport,
  type PageClassificationSummary,
  type SemanticDocumentManifest,
} from "../reader/types";
import {
  buildLines,
  collectEdgePatternCounts,
  filterRunningEdges,
  isCrossPageContinuation,
  isPredominantlyRtl,
  linesToBlocks,
  mergeParagraphContinuation,
  orderColumns,
  type EdgeFilterStats,
  type GroupContext,
  type Line,
} from "../reader/layoutEngine";
import { verifyAndRepairBookIntegrity } from "../reader/integrity";
import { normalizeReaderText } from "../reader/sanitize";
import { inferBookOcrLanguage } from "../reader/extractHeuristics";
import {
  filterAndAssessOcrParagraphs,
  isBoilerplate,
  isComplexScriptText,
} from "../reader/quality";
import { classifyPdfPage, type PdfTextSpanSignal } from "./pdfClassifier";
import { runServerOcrOnImages, type OcrProviderMode, type PageImagePayload } from "./ocrAdapter";
import { rasterizePdfPageInNode } from "./nodePageRasterizer";
import { extractDocumentToUnicodeContext, recoverToUnicodeSpansForPage } from "./pdfToUnicode";
import { tryRunPythonPdfWorker } from "./pythonWorkerClient";
import {
  buildChaptersFromBlocks,
  validateSemanticDocument,
  type SemanticDocumentBundle,
} from "./schema";
import {
  assertNotCancelled,
  assertSafePdfPageCount,
  detectPdfEncryptionMarker,
  PdfValidationError,
  sha256Hex,
} from "./pdfValidator";

export type ProcessingStage =
  | "uploading"
  | "validating_pdf"
  | "queued"
  | "analyzing"
  | "extracting"
  | "ocr"
  | "cleaning"
  | "structuring"
  | "validating"
  | "completed"
  | "failed"
  | "cancelled";

export interface WorkerProgressEvent {
  stage: ProcessingStage;
  processedPages: number;
  totalPages: number;
  progress: number;
}

export interface RunPdfPipelineOptions {
  bookId: string;
  documentVersionId: string;
  version: number;
  sourceUrl: string;
  sourceHash?: string;
  pdfBytes: Uint8Array;
  title?: string;
  author?: string;
  ocrLanguage?: string;
  ocrProvider?: OcrProviderMode;
  chunkSize?: number;
  maxPages?: number;
  signal?: AbortSignal;
  enableOcr?: boolean;
  usePythonWorker?: boolean;
  onProgress?: (event: WorkerProgressEvent) => void;
  onCheckpoint?: (checkpoint: { lastCompletedPage: number; totalPages: number }) => void;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Full chunked backend extraction pipeline supporting large (500+ page) PDFs,
 * multi-column academic layouts (1/2/3 col), Hindi Devanagari/Urdu RTL scripts,
 * smart running header/footer cleaning, raster XObject OCR, chapter structuring,
 * and strict Zod validation.
 */
export async function runPdfToFlowingTextPipeline(
  options: RunPdfPipelineOptions,
): Promise<SemanticDocumentBundle> {
  const startedAt = Date.now();
  const {
    bookId,
    documentVersionId,
    version,
    pdfBytes,
    title: providedTitle,
    author: providedAuthor,
    ocrLanguage,
    ocrProvider,
    chunkSize = 20,
    maxPages,
    signal,
    enableOcr = true,
    usePythonWorker = process.env.PDF_PYTHON_WORKER === "true",
    onProgress,
    onCheckpoint,
  } = options;

  assertNotCancelled(signal);
  const sourceHash = options.sourceHash || sha256Hex(pdfBytes);
  const warnings: string[] = [];

  if (detectPdfEncryptionMarker(pdfBytes)) {
    warnings.push("PDF contains an /Encrypt dictionary.");
  }

  onProgress?.({ stage: "validating_pdf", processedPages: 0, totalPages: 1, progress: 0.02 });
  onProgress?.({ stage: "analyzing", processedPages: 0, totalPages: 1, progress: 0.04 });

  if (usePythonWorker) {
    const pyRes = await tryRunPythonPdfWorker({
      bookId,
      documentVersionId,
      version,
      pdfBytes,
      title: providedTitle,
      author: providedAuthor,
      ocrLanguage,
      enableOcr,
    });
    if (pyRes.bundle) {
      onProgress?.({
        stage: "completed",
        processedPages: pyRes.bundle.manifest.totalPages,
        totalPages: pyRes.bundle.manifest.totalPages,
        progress: 1,
      });
      return pyRes.bundle;
    }
    if (pyRes.fallbackReason) {
      warnings.push(`Python worker unavailable (${pyRes.fallbackReason}); executed Node extraction pipeline.`);
    }
  }

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const cMapDir = path.resolve(process.cwd(), "node_modules/pdfjs-dist/cmaps");
  const stdFontDir = path.resolve(process.cwd(), "node_modules/pdfjs-dist/standard_fonts");

  let pdf: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
  try {
    const task = pdfjs.getDocument({
      data: new Uint8Array(pdfBytes),
      disableWorker: true,
      cMapUrl: pathToFileURL(cMapDir + path.sep).href,
      cMapPacked: true,
      standardFontDataUrl: pathToFileURL(stdFontDir + path.sep).href,
      useSystemFonts: true,
      verbosity: 0,
    } as Parameters<typeof pdfjs.getDocument>[0]);
    pdf = await task.promise;
  } catch (err) {
    const name = (err as { name?: string })?.name || "";
    const msg = err instanceof Error ? err.message : String(err);
    if (name === "PasswordException" || /password/i.test(msg)) {
      throw new PdfValidationError(
        "This PDF is password-protected or encrypted and cannot be converted automatically.",
        422,
        "PDF_PASSWORD_PROTECTED",
      );
    }
    throw new PdfValidationError(
      `PDF file appears malformed or unreadable (${msg.slice(0, 120)}).`,
      422,
      "PDF_CORRUPT",
    );
  }

  const totalPages = Math.max(1, pdf.numPages || 1);
  assertSafePdfPageCount(totalPages, maxPages);
  assertNotCancelled(signal);
  let docMetaTitle = providedTitle || "";
  let docMetaAuthor = providedAuthor || "";
  let docLanguage = "";

  try {
    const meta = await pdf.getMetadata();
    const info = meta?.info as Record<string, unknown> | undefined;
    if (!docMetaTitle && typeof info?.Title === "string" && info.Title.trim()) {
      docMetaTitle = info.Title.trim();
    }
    if (!docMetaAuthor && typeof info?.Author === "string" && info.Author.trim()) {
      docMetaAuthor = info.Author.trim();
    }
    if (typeof info?.Language === "string" && info.Language.trim()) {
      docLanguage = info.Language.trim().split(/[-_]/)[0].toLowerCase();
    }
  } catch {
    /* ignore missing metadata */
  }

  const outlineTargets: Array<{ title: string; page: number; level: 0 | 1 | 2 }> = [];
  const outlineTitleByPage = new Map<number, string>();
  try {
    const outline = await pdf.getOutline();
    if (outline && Array.isArray(outline)) {
      const walk = async (items: typeof outline, depth: number) => {
        for (const item of items) {
          let pageNum = 1;
          try {
            if (typeof item.dest === "string") {
              const dest = await pdf.getDestination(item.dest);
              if (dest?.[0]) pageNum = (await pdf.getPageIndex(dest[0])) + 1;
            } else if (Array.isArray(item.dest) && item.dest[0]) {
              pageNum = (await pdf.getPageIndex(item.dest[0])) + 1;
            }
          } catch {
            /* keep default page */
          }
          if (item.title?.trim()) {
            const cleanTitle = normalizeReaderText(item.title.trim());
            const pClamped = Math.max(1, Math.min(totalPages, pageNum));
            outlineTargets.push({
              title: cleanTitle,
              page: pClamped,
              level: (depth >= 2 ? 2 : depth) as 0 | 1 | 2,
            });
            if (!outlineTitleByPage.has(pClamped)) {
              outlineTitleByPage.set(pClamped, cleanTitle);
            }
          }
          if (item.items?.length) {
            await walk(item.items, depth + 1);
          }
        }
      };
      await walk(outline, 0);
    }
  } catch {
    /* outline unavailable */
  }

  const toUnicodeCtx = extractDocumentToUnicodeContext(pdfBytes);
  let rawCharCount = 0;
  let normalizedCharCount = 0;
  let puaGlyphsMapped = 0;
  let puaGlyphsUnmapped = 0;
  const legacyHindiPages = new Set<number>();
  const legacyHindiLowConfidencePages = new Set<number>();

  const pageClassifications: Array<PageClassificationSummary & { dir: Direction; needsOcr: boolean }> = [];
  const rawPageData: Array<{
    pageNumber: number;
    pageWidth: number;
    pageHeight: number;
    classification: PageClassificationSummary & { dir: Direction; needsOcr: boolean };
    lines: Line[];
    images: PageImagePayload[];
    rasterMethod?: string;
    rasterWarning?: string;
  }> = [];

  onProgress?.({ stage: "extracting", processedPages: 0, totalPages, progress: 0.1 });

  for (let chunkStart = 1; chunkStart <= totalPages; chunkStart += chunkSize) {
    assertNotCancelled(signal);
    const chunkEnd = Math.min(totalPages, chunkStart + chunkSize - 1);
    for (let p = chunkStart; p <= chunkEnd; p++) {
      assertNotCancelled(signal);
      const page = await pdf.getPage(p);
      try {
        const viewport = page.getViewport({ scale: 1 });
        let imageOpCount = 0;
        let lineRuleCount = 0;
        let hasUnmappedGlyphs = false;
        let hasInvisibleOcrText = false;

        try {
          const ops = await page.getOperatorList();
          const OPS = pdfjs.OPS;
          let textMode = 0;
          const modeStack: number[] = [];
          for (let i = 0; i < ops.fnArray.length; i++) {
            const fn = ops.fnArray[i];
            const args = ops.argsArray?.[i];
            if (fn === OPS.save) {
              modeStack.push(textMode);
            } else if (fn === OPS.restore) {
              if (modeStack.length > 0) textMode = modeStack.pop()!;
            } else if (fn === OPS.setTextRenderingMode && Array.isArray(args)) {
              textMode = Number(args[0] ?? 0);
            } else if (
              fn === OPS.paintImageXObject ||
              fn === OPS.paintInlineImageXObject ||
              fn === OPS.paintImageMaskXObject
            ) {
              imageOpCount += 1;
            } else if (fn === OPS.constructPath || fn === OPS.rectangle) {
              lineRuleCount += 1;
            } else if (
              fn === OPS.showText ||
              fn === OPS.showSpacedText ||
              fn === OPS.nextLineShowText ||
              fn === OPS.nextLineSetSpacingShowText
            ) {
              if (textMode === 3) hasInvisibleOcrText = true;
              if (!hasUnmappedGlyphs) {
                const glyphs = args?.[0];
                if (Array.isArray(glyphs)) {
                  for (const g of glyphs) {
                    if (
                      g &&
                      typeof g === "object" &&
                      (g as { isInFont?: boolean }).isInFont === false &&
                      !(g as { isSpace?: boolean }).isSpace &&
                      ((g as { originalCharCode?: number }).originalCharCode ?? 0) > 0
                    ) {
                      hasUnmappedGlyphs = true;
                      break;
                    }
                  }
                }
              }
            }
          }
        } catch {
          /* operator inspection optional */
        }

        const textContent = await page.getTextContent({ includeMarkedContent: true });
        const styles = (textContent.styles || {}) as Record<
          string,
          { fontFamily?: string; ascent?: number; descent?: number }
        >;

        const pdfjsItems: Array<{
          str?: unknown;
          transform?: number[];
          width?: number;
          fontName?: string;
        }> = [];
        const textSpans: PdfTextSpanSignal[] = [];

        for (const item of textContent.items) {
          if (!("str" in item) || !item.str) continue;
          const t = item.transform as number[];
          const fontName = String(item.fontName || "");
          const fontFamily = styles[fontName]?.fontFamily || "";
          let realFontName = "";
          try {
            if (fontName && page.commonObjs?.has?.(fontName)) {
              const fObj = page.commonObjs.get(fontName) as
                | { name?: string; bold?: boolean; italic?: boolean }
                | undefined;
              if (fObj?.name) realFontName = fObj.name;
              if (fObj?.bold && !/bold|black|heavy|semibold|demi/i.test(realFontName)) {
                realFontName = `${realFontName} Bold`.trim();
              }
              if (fObj?.italic && !/italic|oblique|slanted/i.test(realFontName)) {
                realFontName = `${realFontName} Italic`.trim();
              }
            }
          } catch {
            /* commonObjs lookup optional */
          }
          const combinedFont = [fontName, realFontName, fontFamily].filter(Boolean).join(" ");
          const text = String(item.str);

          pdfjsItems.push({
            str: text,
            transform: t,
            width: Math.max(0, item.width || 0),
            fontName: combinedFont,
          });
          rawCharCount += text.trim().length;
          textSpans.push({
            str: text,
            x: Number(t[4]) || 0,
            y: Number(t[5]) || 0,
            width: Math.max(0, item.width || 0),
          });
        }

        // Recover custom /ToUnicode CMap glyphs (such as Devanagari glyph indices <01>..) dropped by pdf.js
        if (toUnicodeCtx.hasToUnicodeFonts && (hasUnmappedGlyphs || toUnicodeCtx.getPageFontCMaps(p).size > 0)) {
          const recovered = recoverToUnicodeSpansForPage({
            ctx: toUnicodeCtx,
            pageNumber: p,
            existingItems: pdfjsItems,
          });
          for (const rec of recovered) {
            pdfjsItems.push(rec);
            textSpans.push({
              str: rec.str,
              x: Number(rec.transform[4]) || 0,
              y: Number(rec.transform[5]) || 0,
              width: rec.width,
            });
          }
        }

        const lines = buildLines(pdfjsItems);
        for (const l of lines) {
          normalizedCharCount += l.text.length;
          puaGlyphsMapped += l.puaMapped ?? 0;
          puaGlyphsUnmapped += l.puaUnmapped ?? 0;
          if (l.legacyHindiConverted) legacyHindiPages.add(p);
          if (l.legacyHindiLowConfidence) legacyHindiLowConfidencePages.add(p);
        }
        const orderedPreview = orderColumns(lines, viewport.width);

        const classification = classifyPdfPage({
          pageNumber: p,
          pageWidth: viewport.width,
          pageHeight: viewport.height,
          textSpans,
          rawLines: orderedPreview.map((l) => l.text),
          imageOpCount,
          lineRuleCount,
          hasInvisibleOcrText,
        });
        pageClassifications.push(classification);

        let images: PageImagePayload[] = [];
        let rasterMethod: string | undefined;
        let rasterWarning: string | undefined;
        if (classification.needsOcr && enableOcr) {
          const rasterRes = await rasterizePdfPageInNode({
            page,
            OPS: pdfjs.OPS as unknown as Record<string, number>,
            pageNumber: p,
            pageWidth: viewport.width,
            pageHeight: viewport.height,
            pdfBytes,
            dpi: 200,
            forceFullPageRender: imageOpCount === 0,
          });
          images = rasterRes.images;
          rasterMethod = rasterRes.method;
          rasterWarning = rasterRes.warning;
        }

        rawPageData.push({
          pageNumber: p,
          pageWidth: viewport.width,
          pageHeight: viewport.height,
          classification,
          lines,
          images,
          rasterMethod,
          rasterWarning,
        });
      } finally {
        page.cleanup();
      }
    }

    onProgress?.({
      stage: "extracting",
      processedPages: chunkEnd,
      totalPages,
      progress: 0.1 + 0.45 * (chunkEnd / totalPages),
    });
    onCheckpoint?.({ lastCompletedPage: chunkEnd, totalPages });
    await yieldToEventLoop();
  }

  onProgress?.({ stage: "cleaning", processedPages: 0, totalPages, progress: 0.58 });
  assertNotCancelled(signal);
  const edgeStats: EdgeFilterStats = { removedHeaders: 0, removedFooters: 0, removedRecords: [] };

  const allLineSizes = rawPageData
    .flatMap((r) =>
      r.lines.flatMap((l) => {
        const w = Math.max(1, Math.min(8, Math.round(l.text.length / 18)));
        return Array.from({ length: w }, () => l.size);
      }),
    )
    .sort((a, b) => a - b);
  const initialBodySize =
    allLineSizes.length > 0 ? allLineSizes[Math.floor(allLineSizes.length / 2)] : 12;

  // Pass 1: document-wide edge frequency collection so Page 1 running headers are stripped identically to Pages 2..N
  const edgeTextCounts = collectEdgePatternCounts(rawPageData, initialBodySize, outlineTitleByPage);

  const groupCtx: GroupContext = {
    bodySize: initialBodySize,
    bodySamples: [],
    dehyphenatedCount: 0,
  };

  const blocks: Block[] = [];
  let seq = 0;
  const nextId = () => `v${version}_b${seq++}`;

  let ocrPages = 0;
  let rasterizedPages = 0;
  let digitalPages = 0;
  let ocrConfidenceSum = 0;
  let ocrBlockCount = 0;
  const lowConfidencePages = new Set<number>();

  const needsOcrCount = rawPageData.filter((r) => r.classification.needsOcr).length;
  if (needsOcrCount > 0 && enableOcr) {
    onProgress?.({ stage: "ocr", processedPages: 0, totalPages, progress: 0.65 });
  }

  for (let i = 0; i < rawPageData.length; i++) {
    assertNotCancelled(signal);
    const info = rawPageData[i];
    const cls = info.classification;
    const pageNum = info.pageNumber;

    if (cls.needsOcr && enableOcr && info.images.length > 0) {
      const scriptLang = cls.scriptProfile && cls.scriptProfile !== "und" ? cls.scriptProfile : "";
      const metaLang = docLanguage && docLanguage !== "und" ? docLanguage : "";
      const effectiveLang = inferBookOcrLanguage({
        ocrLanguage,
        metadataLanguage: scriptLang || metaLang,
        title: docMetaTitle,
        author: docMetaAuthor,
        sampleTexts: rawPageData
          .slice(0, 10)
          .map((r) => r.lines.map((l) => l.text).join(" "))
          .filter(Boolean),
      });
      const ocrRes = await runServerOcrOnImages({
        images: info.images,
        languageHint: effectiveLang,
        provider: ocrProvider,
      });
      // Release raw page pixel buffers immediately for 500+ page memory bounds
      info.images.length = 0;

      if (ocrRes.warning && !warnings.includes(ocrRes.warning)) {
        warnings.push(ocrRes.warning);
      }

      const normalizedOcr = ocrRes.paragraphs.map((para) => ({
        ...para,
        text: normalizeReaderText(para.text),
      }));
      const fidelity = filterAndAssessOcrParagraphs(normalizedOcr);

      if (fidelity.usable && fidelity.paragraphs.length > 0) {
        ocrPages += 1;
        for (const para of fidelity.paragraphs) {
          const isComplex = isComplexScriptText(para.text);
          const isLow = para.confidence < (isComplex ? 0.55 : 0.72);
          if (isLow) lowConfidencePages.add(pageNum);
          ocrConfidenceSum += para.confidence;
          ocrBlockCount += 1;
          blocks.push({
            id: nextId(),
            page: pageNum,
            type: "paragraph",
            text: para.text,
            dir: isPredominantlyRtl(para.text) ? "rtl" : cls.dir,
            bbox: para.bbox,
            confidence: Number(para.confidence.toFixed(3)),
            lowConfidence: isLow || undefined,
            ocrEngine: ocrRes.ocrEngine,
            sourceType: "ocr",
          });
        }
        info.lines = [];
        continue;
      }

      if (cls.decision !== "hybrid") {
        rasterizedPages += 1;
        lowConfidencePages.add(pageNum);
        info.lines = [];
        continue;
      }
    } else if (
      cls.decision === "raster_fallback" ||
      cls.classification === "scanned" ||
      cls.classification === "unreadable" ||
      (cls.needsOcr && cls.decision !== "hybrid")
    ) {
      if (info.rasterWarning && !warnings.includes(info.rasterWarning)) {
        warnings.push(info.rasterWarning);
      }
      rasterizedPages += 1;
      lowConfidencePages.add(pageNum);
      info.lines = [];
      info.images.length = 0;
      continue;
    }

    const edgeCleaned = filterRunningEdges(
      info.lines,
      info.pageHeight,
      groupCtx.bodySize,
      edgeTextCounts,
      outlineTitleByPage.get(pageNum),
      edgeStats,
      { precounted: true, pageNumber: pageNum },
    );
    const boilerplateFiltered: Line[] = [];
    for (const line of edgeCleaned) {
      if (isBoilerplate(line.text)) {
        edgeStats.removedRecords?.push({
          page: pageNum,
          kind: "boilerplate",
          text: line.text.slice(0, 120),
          reason: "Distributor/archive boilerplate",
          confidence: 0.95,
        });
        continue;
      }
      boilerplateFiltered.push(line);
    }
    const cleanedLines = orderColumns(boilerplateFiltered, info.pageWidth);
    info.lines = [];
    info.images.length = 0;

    if (cleanedLines.length === 0) {
      if (cls.classification === "unreadable") {
        rasterizedPages += 1;
        warnings.push(`Page ${pageNum} contains no extractable text or images.`);
      }
      continue;
    }

    digitalPages += 1;
    const { blocks: pageBlocks } = linesToBlocks(cleanedLines, pageNum, groupCtx, nextId);
    for (const tb of pageBlocks) {
      tb.confidence = cls.confidence;
      tb.ocrEngine = tb.ocrEngine || "pdfjs-layout";
      tb.sourceType = tb.sourceType || "digital";
      blocks.push(tb);
    }

    if ((i + 1) % chunkSize === 0) {
      onProgress?.({
        stage: needsOcrCount > 0 ? "ocr" : "cleaning",
        processedPages: i + 1,
        totalPages,
        progress: 0.65 + 0.2 * ((i + 1) / rawPageData.length),
      });
      await yieldToEventLoop();
    }
  }

  onProgress?.({ stage: "structuring", processedPages: totalPages, totalPages, progress: 0.88 });
  const mergedBlocks: Block[] = [];
  for (const b of blocks) {
    const prev = mergedBlocks[mergedBlocks.length - 1];
    if (
      prev &&
      prev.type === "paragraph" &&
      b.type === "paragraph" &&
      prev.page + 1 === b.page &&
      isCrossPageContinuation(prev, b)
    ) {
      mergeParagraphContinuation(prev, b, groupCtx);
      continue;
    }
    mergedBlocks.push(b);
  }

  if (mergedBlocks.length === 0) {
    mergedBlocks.push({
      id: nextId(),
      page: 1,
      type: "paragraph",
      text: "No readable text could be extracted from this PDF page stream. Switch to Original PDF view to inspect the source pages.",
      dir: "ltr",
      confidence: 0,
      lowConfidence: true,
      ocrEngine: "pdfjs-layout",
      sourceType: "digital",
    });
    warnings.push("No extractable blocks were produced across the document.");
  }

  const rawChapters: Chapter[] = [];
  if (outlineTargets.length > 0) {
    for (let oi = 0; oi < outlineTargets.length; oi++) {
      const target = outlineTargets[oi];
      let idx = mergedBlocks.findIndex((b) => b.page >= target.page);
      if (idx < 0) idx = 0;
      const last = rawChapters[rawChapters.length - 1];
      if (!last || last.blockIndex !== idx || last.title !== target.title) {
        rawChapters.push({
          id: `ch_${oi + 1}`,
          title: target.title,
          blockIndex: idx,
          page: target.page,
          level: target.level,
        });
      }
    }
  } else {
    mergedBlocks.forEach((b, idx) => {
      if (b.type === "heading" && b.level <= 2) {
        rawChapters.push({
          id: `ch_${rawChapters.length + 1}`,
          title: b.text.slice(0, 80),
          blockIndex: idx,
          page: b.page,
          level: (b.level - 1) as 0 | 1,
        });
      }
    });
  }

  const { chapters, manifestChapters } = buildChaptersFromBlocks({
    documentId: documentVersionId,
    versionNumber: version,
    blocks: mergedBlocks,
    rawChapters,
    totalPages,
  });

  const pageToBlockMap: Record<string, string> = {};
  for (const b of mergedBlocks) {
    const key = String(b.page);
    if (!pageToBlockMap[key]) {
      pageToBlockMap[key] = b.id;
    }
  }

  const langCounts = new Map<string, number>();
  let rtlPages = 0;
  for (const pc of pageClassifications) {
    if (pc.scriptProfile !== "und") {
      langCounts.set(pc.scriptProfile, (langCounts.get(pc.scriptProfile) ?? 0) + 1);
    }
    if (pc.dir === "rtl") rtlPages += 1;
  }

  let resolvedLang = docLanguage || ocrLanguage || "en";
  if (!docLanguage && langCounts.size > 0) {
    resolvedLang = Array.from(langCounts.entries()).sort((a, b) => b[1] - a[1])[0][0];
  }
  const docDir: Direction = rtlPages > totalPages * 0.4 ? "rtl" : "ltr";
  const sourceType: "digital" | "scanned" | "mixed" =
    ocrPages === totalPages ? "scanned" : ocrPages > 0 || rasterizedPages > 0 ? "mixed" : "digital";

  const avgConfidence =
    ocrBlockCount > 0
      ? Number((ocrConfidenceSum / ocrBlockCount).toFixed(3))
      : pageClassifications.length > 0
        ? Number(
            (
              pageClassifications.reduce((s, p) => s + p.confidence, 0) /
              pageClassifications.length
            ).toFixed(3),
          )
        : 1;

  const convertedHindiArr = Array.from(legacyHindiPages).sort((a, b) => a - b);
  const lowConfHindiArr = Array.from(legacyHindiLowConfidencePages).sort((a, b) => a - b);

  const integrity = verifyAndRepairBookIntegrity({
    blocks: mergedBlocks,
    rawCharCount,
    normalizedCharCount,
    legacyHindiPagesConverted: convertedHindiArr,
    legacyHindiLowConfidencePages: lowConfHindiArr,
    puaGlyphsMapped,
    puaGlyphsUnmapped,
    removedSegments: edgeStats.removedRecords ?? [],
  });
  for (const iw of integrity.warnings) {
    if ((iw.severity === "warning" || iw.severity === "error" || iw.code === "LEGACY_HINDI_CONVERTED") && !warnings.includes(iw.message)) {
      warnings.push(iw.message);
    }
  }

  const qualityReport: ExtractionQualityReport = {
    algorithmVersion: FLOW_ALGORITHM_VERSION,
    digitalPages,
    ocrPages,
    rasterizedPages,
    removedHeadersCount: edgeStats.removedHeaders,
    removedFootersCount: edgeStats.removedFooters,
    dehyphenatedWordsCount: groupCtx.dehyphenatedCount ?? 0,
    avgConfidence,
    lowConfidencePages: Array.from(lowConfidencePages).sort((a, b) => a - b),
    warnings,
    processingDurationMs: Math.max(1, Date.now() - startedAt),
    pageClassifications:
      pageClassifications.length <= 200
        ? pageClassifications.map(({ dir: _d, needsOcr: _n, ...rest }) => rest)
        : undefined,
    legacyHindiPages: convertedHindiArr,
    integrity,
  };

  const manifest: SemanticDocumentManifest = {
    documentId: documentVersionId,
    bookId,
    versionNumber: version,
    schemaVersion: SEMANTIC_SCHEMA_VERSION,
    status: "completed",
    primaryLanguage: resolvedLang,
    direction: docDir,
    totalPages,
    totalChapters: chapters.length,
    totalBlocks: mergedBlocks.length,
    qualityReport,
    chapters: manifestChapters,
    pageToBlockMap,
  };

  const bundle: SemanticDocumentBundle = {
    manifest,
    chapters,
    allBlocks: mergedBlocks,
    qualityReport,
    pageClassifications: pageClassifications.map(({ dir: _d, needsOcr: _n, ...rest }) => rest),
    sourceHash,
    sourceType,
    ocrUsed: ocrPages > 0,
    title: docMetaTitle || "Untitled Document",
    author: docMetaAuthor || undefined,
    createdAt: new Date().toISOString(),
  };

  onProgress?.({ stage: "validating", processedPages: totalPages, totalPages, progress: 0.96 });
  const validation = validateSemanticDocument(bundle);
  if (!validation.valid) {
    throw new PdfValidationError(
      `Semantic output validation failed: ${validation.errors.slice(0, 3).join("; ")}`,
      500,
      "SCHEMA_VALIDATION_FAILED",
    );
  }

  onProgress?.({ stage: "completed", processedPages: totalPages, totalPages, progress: 1 });
  return bundle;
}
