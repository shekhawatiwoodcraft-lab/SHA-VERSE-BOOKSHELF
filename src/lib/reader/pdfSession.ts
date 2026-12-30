/**
 * Pure helpers + Shared PDF Document Session Registry for Sha-Verse: Bookshelf.
 *
 * Ensures ONE reusable PDFDocumentProxy, ONE outline/metadata lookup, ONE
 * page-analysis cache, and ONE bounded rendered-canvas LRU cache are shared
 * across Original PDF Mode (`PDFViewer`) and Flowing Text Mode (`extract.ts`).
 *
 * Pure helpers have zero browser/pdf.js imports so Node unit tests can verify
 * cache fingerprinting, LRU eviction, ref-counting, invalidation, and reading
 * position synchronization directly.
 */
import type { PdfPageAnalysis } from "./pdfLayout";
import { FLOW_ALGORITHM_VERSION, REFLOW_MODEL_VERSION, type Block } from "./types";

export interface PdfOutlineNode {
  title: string;
  pageNumber: number;
  items?: PdfOutlineNode[];
}

export interface PdfMetadataInfo {
  Title?: string;
  Author?: string;
  Language?: string;
}

export interface PdfCacheIdentityInput {
  bookId: string;
  url?: string | null;
  algorithmVersion?: string;
  modelVersion?: number;
  ocr?: boolean;
  ocrLanguage?: string;
}

export interface RenderedCanvasKeyInput {
  page: number;
  pixelWidth: number;
  pixelHeight: number;
  fitMode: "page" | "width";
  scale: number;
}

export interface CachedPageCanvasEntry<TCanvas = HTMLCanvasElement> {
  key: string;
  page: number;
  pixelWidth: number;
  pixelHeight: number;
  fitMode: "page" | "width";
  scale: number;
  canvas: TCanvas;
  edgeColors: PdfPageAnalysis["edgeColors"];
  createdAt: number;
}

const VOLATILE_QUERY_PARAMS = new Set([
  "token",
  "sig",
  "signature",
  "expires",
  "exp",
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-date",
  "x-amz-expires",
  "x-amz-security-token",
  "googleaccessid",
  "policy",
  "key-pair-id",
  "download",
]);

/**
 * Normalizes a PDF URL into a stable source identity that preserves file path
 * and explicit version parameters (e.g. `v`, `version`, `updated_at`) while
 * ignoring short-lived signed-URL tokens so cached Flowing Text survives
 * Supabase signed-URL refreshes WITHOUT serving stale text for updated PDFs.
 */
export function normalizePdfSourceIdentity(url: string | null | undefined): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("blob:") || trimmed.startsWith("data:")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, "https://shaverse.local");
    const keptParams: Array<[string, string]> = [];
    parsed.searchParams.forEach((value, key) => {
      if (!VOLATILE_QUERY_PARAMS.has(key.toLowerCase())) {
        keptParams.push([key, value]);
      }
    });
    keptParams.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const qs = keptParams.length
      ? `?${keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}`
      : "";
    const origin = trimmed.startsWith("http://") || trimmed.startsWith("https://") ? parsed.origin : "";
    return `${origin}${parsed.pathname}${qs}`;
  } catch {
    return trimmed.split("#")[0];
  }
}

/**
 * Deterministic cache key / fingerprint combining bookId, normalized source
 * identity, model version, extraction algorithm version, and OCR config.
 */
export function buildPdfCacheIdentity(input: PdfCacheIdentityInput): string {
  const modelVersion = input.modelVersion ?? REFLOW_MODEL_VERSION;
  const algorithmVersion = input.algorithmVersion ?? FLOW_ALGORITHM_VERSION;
  const source = normalizePdfSourceIdentity(input.url);
  const ocrFlag = input.ocr ? "ocr1" : "ocr0";
  const ocrLang = (input.ocrLanguage || "auto").trim().toLowerCase();
  return `v${modelVersion}|${algorithmVersion}|${input.bookId}|${source}|${ocrFlag}|${ocrLang}`;
}

export function buildRenderedCanvasKey(input: RenderedCanvasKeyInput): string {
  const roundedScale = Math.round(input.scale * 100) / 100;
  return `${input.page}|${input.pixelWidth}x${input.pixelHeight}|${input.fitMode}|${roundedScale}`;
}

export function shouldReuseCachedPageCanvas<TCanvas>(
  entry: CachedPageCanvasEntry<TCanvas> | undefined | null,
  expected: RenderedCanvasKeyInput,
): boolean {
  if (!entry) return false;
  return entry.key === buildRenderedCanvasKey(expected);
}

/** Insert/touch an entry in a JS Map-based LRU cache and evict oldest entries beyond `maxEntries`. */
export function touchLruEntry<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  maxEntries: number,
  onEvict?: (evictedKey: K, evictedValue: V) => void,
): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > Math.max(1, maxEntries)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = map.get(oldestKey)!;
    map.delete(oldestKey);
    onEvict?.(oldestKey, evicted);
  }
}

/**
 * Finds the best matching block index for a 1-based PDF page number when
 * switching from Original PDF Mode -> Flowing Text Mode.
 * Falls back cleanly to the nearest preceding or following page so the user
 * never jumps back to page 1 unexpectedly.
 */
export function resolveNearestBlockIndexForPage(
  blocks: ReadonlyArray<Pick<Block, "page" | "type">> | null | undefined,
  pageStartIndex: Map<number, number>,
  targetPage: number,
): number {
  if (!blocks?.length || targetPage < 1) return -1;

  const exact = pageStartIndex.get(targetPage);
  if (exact !== undefined) return exact;

  // Prefer nearest preceding page that has extracted blocks
  for (let p = targetPage - 1; p >= 1; p--) {
    const idx = pageStartIndex.get(p);
    if (idx !== undefined) return idx;
  }

  // Otherwise choose the earliest available block on or after targetPage
  let bestPage = Number.POSITIVE_INFINITY;
  let bestIdx = -1;
  pageStartIndex.forEach((idx, page) => {
    if (page >= targetPage && page < bestPage) {
      bestPage = page;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

/** Minimal interface matching the PDF.js proxy surface used by the registry. */
export interface SharedPdfProxyLike {
  numPages: number;
  destroy: () => Promise<void> | void;
  getOutline?: () => Promise<unknown>;
  getMetadata?: () => Promise<{ info?: PdfMetadataInfo } | null>;
}

export interface ManagedPdfSession<TDoc extends SharedPdfProxyLike = SharedPdfProxyLike, TCanvas = HTMLCanvasElement> {
  readonly sessionKey: string;
  readonly bookId: string;
  readonly sourceIdentity: string;
  readonly url: string;
  readonly pdf: TDoc;
  readonly numPages: number;
  readonly pageAnalysisCache: Map<number, PdfPageAnalysis>;
  readonly renderedPageCache: Map<string, CachedPageCanvasEntry<TCanvas>>;
  outline: PdfOutlineNode[] | null;
  outlinePromise: Promise<PdfOutlineNode[] | null> | null;
  metadata: PdfMetadataInfo | null;
  metadataPromise: Promise<PdfMetadataInfo> | null;
  refCount: number;
  lastAccessAt: number;
  destroyed: boolean;
}

export interface AcquiredPdfSession<TDoc extends SharedPdfProxyLike = SharedPdfProxyLike, TCanvas = HTMLCanvasElement> {
  session: ManagedPdfSession<TDoc, TCanvas>;
  reused: boolean;
  release: () => void;
}

interface PdfSessionRegistryOptions<TDoc extends SharedPdfProxyLike> {
  maxIdleSessions?: number;
  maxRenderedPagesPerSession?: number;
  destroyDelayMs?: number;
  onCanvasEvict?: (entry: CachedPageCanvasEntry<unknown>) => void;
  loadDocument: (url: string, signal?: AbortSignal) => Promise<TDoc>;
}

/**
 * Ref-counted, LRU-bounded registry of shared PDF document sessions.
 * Keeps active documents warm across rapid mode switches (PDF ↔ Flow) while
 * guaranteeing safe cleanup when switching books or unmounting completely.
 */
export class PdfSessionRegistry<
  TDoc extends SharedPdfProxyLike = SharedPdfProxyLike,
  TCanvas = HTMLCanvasElement,
> {
  private readonly sessions = new Map<string, ManagedPdfSession<TDoc, TCanvas>>();
  private readonly inFlight = new Map<string, Promise<ManagedPdfSession<TDoc, TCanvas>>>();
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly maxIdleSessions: number;
  readonly maxRenderedPagesPerSession: number;
  private readonly destroyDelayMs: number;
  private readonly onCanvasEvict?: (entry: CachedPageCanvasEntry<unknown>) => void;
  private readonly loadDocument: (url: string, signal?: AbortSignal) => Promise<TDoc>;

  // Observable counters for diagnostics & automated tests
  public stats = {
    loadsStarted: 0,
    sessionHits: 0,
    inFlightDedupeHits: 0,
    sessionsDestroyed: 0,
  };

  constructor(options: PdfSessionRegistryOptions<TDoc>) {
    this.maxIdleSessions = options.maxIdleSessions ?? 2;
    this.maxRenderedPagesPerSession = options.maxRenderedPagesPerSession ?? 6;
    this.destroyDelayMs = options.destroyDelayMs ?? 15_000;
    this.onCanvasEvict = options.onCanvasEvict;
    this.loadDocument = options.loadDocument;
  }

  public makeSessionKey(bookId: string | undefined, url: string): string {
    const sourceIdentity = normalizePdfSourceIdentity(url);
    return `${bookId || "anon"}|${sourceIdentity}`;
  }

  public peek(bookId: string | undefined, url: string): ManagedPdfSession<TDoc, TCanvas> | null {
    const key = this.makeSessionKey(bookId, url);
    const hit = this.sessions.get(key);
    if (!hit || hit.destroyed) return null;
    hit.lastAccessAt = Date.now();
    return hit;
  }

  private cancelIdleDestroy(key: string): void {
    const timer = this.idleTimers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.idleTimers.delete(key);
    }
  }

  private destroySessionNow(key: string): void {
    this.cancelIdleDestroy(key);
    const session = this.sessions.get(key);
    if (!session) return;
    this.sessions.delete(key);
    if (session.destroyed) return;
    session.destroyed = true;
    session.pageAnalysisCache.clear();
    session.renderedPageCache.forEach((entry) => this.onCanvasEvict?.(entry));
    session.renderedPageCache.clear();
    this.stats.sessionsDestroyed += 1;
    try {
      void session.pdf.destroy();
    } catch {
      /* ignore teardown errors */
    }
  }

  private enforceIdleLimit(): void {
    const idleEntries = Array.from(this.sessions.values())
      .filter((s) => s.refCount <= 0 && !s.destroyed)
      .sort((a, b) => a.lastAccessAt - b.lastAccessAt);
    const excess = idleEntries.length - this.maxIdleSessions;
    for (let i = 0; i < excess; i++) {
      this.destroySessionNow(idleEntries[i].sessionKey);
    }
  }

  private scheduleIdleDestroy(key: string): void {
    this.cancelIdleDestroy(key);
    this.enforceIdleLimit();
    if (this.destroyDelayMs <= 0) {
      return;
    }
    const timer = setTimeout(() => {
      this.idleTimers.delete(key);
      const current = this.sessions.get(key);
      if (current && current.refCount <= 0 && !current.destroyed) {
        this.destroySessionNow(key);
      }
    }, this.destroyDelayMs);
    this.idleTimers.set(key, timer);
  }

  private createReleaseHandle(session: ManagedPdfSession<TDoc, TCanvas>): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      session.refCount = Math.max(0, session.refCount - 1);
      session.lastAccessAt = Date.now();
      if (session.refCount === 0 && !session.destroyed) {
        this.scheduleIdleDestroy(session.sessionKey);
      }
    };
  }

  public async acquire(params: {
    bookId?: string;
    url: string;
    signal?: AbortSignal;
  }): Promise<AcquiredPdfSession<TDoc, TCanvas>> {
    const sourceIdentity = normalizePdfSourceIdentity(params.url);
    const sessionKey = this.makeSessionKey(params.bookId, params.url);

    // 1) Reuse warm active session immediately
    const existing = this.sessions.get(sessionKey);
    if (existing && !existing.destroyed) {
      this.cancelIdleDestroy(sessionKey);
      existing.refCount += 1;
      existing.lastAccessAt = Date.now();
      this.stats.sessionHits += 1;
      return {
        session: existing,
        reused: true,
        release: this.createReleaseHandle(existing),
      };
    }

    // 2) Deduplicate concurrent cold loads for the exact same document
    let loadPromise = this.inFlight.get(sessionKey);
    let reused = false;
    if (loadPromise) {
      reused = true;
      this.stats.inFlightDedupeHits += 1;
    } else {
      this.stats.loadsStarted += 1;
      loadPromise = this.loadDocument(params.url, params.signal)
        .then((pdf) => {
          const session: ManagedPdfSession<TDoc, TCanvas> = {
            sessionKey,
            bookId: params.bookId || "anon",
            sourceIdentity,
            url: params.url,
            pdf,
            numPages: pdf.numPages,
            pageAnalysisCache: new Map(),
            renderedPageCache: new Map(),
            outline: null,
            outlinePromise: null,
            metadata: null,
            metadataPromise: null,
            refCount: 0,
            lastAccessAt: Date.now(),
            destroyed: false,
          };
          this.sessions.set(sessionKey, session);
          return session;
        })
        .finally(() => {
          this.inFlight.delete(sessionKey);
        });
      this.inFlight.set(sessionKey, loadPromise);
    }

    const session = await loadPromise;
    this.cancelIdleDestroy(sessionKey);
    session.refCount += 1;
    session.lastAccessAt = Date.now();

    if (params.signal?.aborted) {
      const release = this.createReleaseHandle(session);
      release();
      const abortErr = new Error("Aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    return {
      session,
      reused,
      release: this.createReleaseHandle(session),
    };
  }

  public invalidateBook(bookId: string, keepSourceIdentity?: string): void {
    const keepNorm = keepSourceIdentity ? normalizePdfSourceIdentity(keepSourceIdentity) : undefined;
    for (const [key, session] of Array.from(this.sessions.entries())) {
      if (session.bookId === bookId && (!keepNorm || session.sourceIdentity !== keepNorm)) {
        this.destroySessionNow(key);
      }
    }
  }

  public saveRenderedPage(
    session: ManagedPdfSession<TDoc, TCanvas>,
    entry: CachedPageCanvasEntry<TCanvas>,
  ): void {
    if (session.destroyed) return;
    touchLruEntry(
      session.renderedPageCache,
      entry.key,
      entry,
      this.maxRenderedPagesPerSession,
      (_k, evicted) => this.onCanvasEvict?.(evicted),
    );
  }

  public getRenderedPage(
    session: ManagedPdfSession<TDoc, TCanvas>,
    expected: RenderedCanvasKeyInput,
  ): CachedPageCanvasEntry<TCanvas> | null {
    if (session.destroyed) return null;
    const key = buildRenderedCanvasKey(expected);
    const entry = session.renderedPageCache.get(key);
    if (!shouldReuseCachedPageCanvas(entry, expected)) return null;
    touchLruEntry(
      session.renderedPageCache,
      key,
      entry!,
      this.maxRenderedPagesPerSession,
      (_k, evicted) => this.onCanvasEvict?.(evicted),
    );
    return entry!;
  }

  public getActiveCount(): number {
    return Array.from(this.sessions.values()).filter((s) => !s.destroyed).length;
  }

  public disposeAll(): void {
    for (const key of Array.from(this.sessions.keys())) {
      this.destroySessionNow(key);
    }
    this.inFlight.clear();
  }
}

/* ---------------- Browser PDF.js Singleton Session Manager ---------------- */

let browserRegistry: PdfSessionRegistry<
  import("pdfjs-dist").PDFDocumentProxy,
  HTMLCanvasElement
> | null = null;
let workerConfigured = false;

async function ensureBrowserRegistry() {
  if (browserRegistry) return browserRegistry;
  const [pdfjsLib, workerMod] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  if (!workerConfigured && typeof window !== "undefined") {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    workerConfigured = true;
  }
  browserRegistry = new PdfSessionRegistry<
    import("pdfjs-dist").PDFDocumentProxy,
    HTMLCanvasElement
  >({
    maxIdleSessions: 2,
    maxRenderedPagesPerSession: 6,
    destroyDelayMs: 25_000,
    onCanvasEvict: (entry) => {
      const c = entry.canvas as HTMLCanvasElement | undefined;
      if (c && typeof c === "object" && "width" in c && "height" in c) {
        // Release GPU/RAM backing store immediately on eviction
        c.width = 0;
        c.height = 0;
      }
    },
    loadDocument: async (url: string) => {
      const loadingTask = pdfjsLib.getDocument({
        url,
        cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/standard_fonts/`,
        disableStream: false,
        disableAutoFetch: true,
        rangeChunkSize: 524288, // 512 KB balanced range chunks for fast page 1 + smooth extraction
        withCredentials: false,
      });
      return loadingTask.promise;
    },
  });
  return browserRegistry;
}

export async function acquirePdfSession(params: {
  bookId?: string;
  url: string;
  signal?: AbortSignal;
}) {
  const registry = await ensureBrowserRegistry();
  return registry.acquire(params);
}

export function getPdfSessionRegistrySync() {
  return browserRegistry;
}

export function invalidatePdfSessionForBook(bookId: string, keepUrl?: string): void {
  browserRegistry?.invalidateBook(bookId, keepUrl);
}

/** Deduplicated cached PDF metadata lookup on a shared session. */
export async function getSessionPdfMetadata(
  session: ManagedPdfSession<import("pdfjs-dist").PDFDocumentProxy, HTMLCanvasElement>,
): Promise<PdfMetadataInfo> {
  if (session.metadata) return session.metadata;
  if (!session.metadataPromise) {
    session.metadataPromise = (async () => {
      try {
        const meta = await session.pdf.getMetadata();
        const info = (meta?.info as PdfMetadataInfo | undefined) ?? {};
        session.metadata = info;
        return info;
      } catch {
        session.metadata = {};
        return {};
      }
    })();
  }
  return session.metadataPromise;
}

/** Deduplicated cached PDF outline extraction on a shared session. */
export async function getSessionPdfOutline(
  session: ManagedPdfSession<import("pdfjs-dist").PDFDocumentProxy, HTMLCanvasElement>,
): Promise<PdfOutlineNode[] | null> {
  if (session.outline) return session.outline;
  if (!session.outlinePromise) {
    session.outlinePromise = (async () => {
      try {
        const rawOutline = await session.pdf.getOutline();
        if (!rawOutline?.length) {
          session.outline = [];
          return [];
        }
        type OutlineItem = NonNullable<typeof rawOutline>[number];
        const walk = async (items: OutlineItem[], level = 0): Promise<PdfOutlineNode[]> => {
          const out: PdfOutlineNode[] = [];
          for (const item of items) {
            let pageNumber = 1;
            try {
              if (item.dest) {
                const dest =
                  typeof item.dest === "string"
                    ? await session.pdf.getDestination(item.dest)
                    : item.dest;
                if (dest?.[0]) {
                  const idx = await session.pdf.getPageIndex(
                    dest[0] as Parameters<import("pdfjs-dist").PDFDocumentProxy["getPageIndex"]>[0],
                  );
                  pageNumber = idx + 1;
                }
              }
            } catch {
              /* skip unresolvable destination */
            }
            const node: PdfOutlineNode = { title: item.title, pageNumber };
            if (item.items?.length && level < 3) {
              node.items = await walk(item.items, level + 1);
            }
            out.push(node);
          }
          return out;
        };
        const resolved = await walk(rawOutline, 0);
        session.outline = resolved;
        return resolved;
      } catch {
        return null;
      }
    })();
  }
  return session.outlinePromise;
}
