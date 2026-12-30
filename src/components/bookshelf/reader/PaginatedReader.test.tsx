/**
 * Content-integrity guard for the Bookshelf reader: every extracted block must
 * be mounted exactly once in the continuous document — no loss, no duplication,
 * no clipping — regardless of typography settings.
 */
import React from "react";
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import PaginatedReader from "./PaginatedReader";
import { DEFAULT_READER_SETTINGS, type ReaderSettings } from "@/lib/reader/settings";
import type { Block, ReflowBook } from "@/lib/reader/types";

function makeBook(count: number): ReflowBook {
  const blocks: Block[] = Array.from({ length: count }, (_, i) =>
    i % 25 === 0
      ? {
          id: `b${i}`,
          page: Math.floor(i / 10) + 1,
          type: "heading",
          level: 2,
          text: `Chapter ${i}`,
          dir: "ltr",
        }
      : {
          id: `b${i}`,
          page: Math.floor(i / 10) + 1,
          type: "paragraph",
          text: `Paragraph number ${i} with enough words to wrap across several rendered lines.`,
          dir: "ltr",
        }
  );
  return {
    version: 5,
    bookId: "test",
    meta: { totalPages: 40, scanned: false, dir: "ltr", title: "Test" },
    blocks,
    chapters: [],
  };
}

// jsdom has no ResizeObserver / rAF-driven layout.
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const mount = (book: ReflowBook, settings: ReaderSettings) => {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      root = createRoot(container!);
    });
  }
  act(() => {
    root!.render(
      <PaginatedReader book={book} settings={settings} highlights={[]} />
    );
  });
  return Array.from(container.querySelectorAll("[data-block-id]")).map(
    (n) => (n as HTMLElement).dataset.blockId
  );
};

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe("PaginatedReader content integrity", () => {
  it("renders every block exactly once", () => {
    const book = makeBook(400);
    const ids = mount(book, DEFAULT_READER_SETTINGS);
    expect(ids.length).toBe(book.blocks.length);
    expect(new Set(ids).size).toBe(book.blocks.length);
    expect(ids[ids.length - 1]).toBe("b399");
  });

  it("keeps every block after a typography change (true reflow, no re-chunking)", () => {
    const book = makeBook(120);
    mount(book, DEFAULT_READER_SETTINGS);
    const ids = mount(book, {
      ...DEFAULT_READER_SETTINGS,
      fontSize: 30,
      margin: 3,
      justify: true,
    });
    expect(new Set(ids).size).toBe(book.blocks.length);
  });

  it("never hides continuation text when stale inline runs diverge from paragraph text", () => {
    const book: ReflowBook = {
      version: 10,
      bookId: "runs-safety",
      meta: { totalPages: 2, scanned: false, dir: "ltr", title: "Safety Test" },
      blocks: [
        {
          id: "merged1",
          page: 1,
          type: "paragraph",
          dir: "ltr",
          text: "Opening words from page one continuing onto page two completely.",
          // Deliberately broken/truncated runs (as older extractor versions produced)
          runs: [{ text: "Opening words ", bold: true }, { text: "from page one" }],
        },
      ],
      chapters: [],
    };
    mount(book, DEFAULT_READER_SETTINGS);
    const el = container!.querySelector('[data-block-id="merged1"] [data-block-text]');
    expect(el?.textContent).toBe("Opening words from page one continuing onto page two completely.");
  });

  it("renders matching bold/italic/underline runs, RTL dir, search highlights, and Original PDF page button", () => {
    let openedPage: number | null = null;
    const book: ReflowBook = {
      version: 10,
      bookId: "rich-ui",
      meta: { totalPages: 2, scanned: true, dir: "ltr", title: "Rich UI" },
      blocks: [
        {
          id: "styled1",
          page: 1,
          type: "paragraph",
          dir: "ltr",
          text: "Bold italic and underlined phrasing.",
          runs: [
            { text: "Bold", bold: true },
            { text: " " },
            { text: "italic", italic: true },
            { text: " and " },
            { text: "underlined", underline: true },
            { text: " phrasing." },
          ],
        },
        {
          id: "rtl1",
          page: 2,
          type: "paragraph",
          dir: "rtl",
          lowConfidence: true,
          text: "یہ اردو متن محفوظ ہے۔",
        },
      ],
      chapters: [],
    };

    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      root = createRoot(container!);
    });
    act(() => {
      root!.render(
        <PaginatedReader
          book={book}
          settings={DEFAULT_READER_SETTINGS}
          highlights={[]}
          onOpenOriginalPage={(p) => {
            openedPage = p;
          }}
        />,
      );
    });

    const styledEl = container.querySelector('[data-block-id="styled1"] [data-block-text]')!;
    expect(styledEl.textContent).toBe("Bold italic and underlined phrasing.");
    expect(styledEl.querySelector("strong")?.textContent).toBe("Bold");
    expect(styledEl.querySelector("em")?.textContent).toBe("italic");
    expect(styledEl.querySelector(".underline")?.textContent).toBe("underlined");

    const rtlEl = container.querySelector('[data-block-id="rtl1"] [data-block-text]')!;
    expect(rtlEl.getAttribute("dir")).toBe("rtl");
    expect(rtlEl.textContent).toContain("اردو");

    const origBtn = container.querySelector('[data-block-id="rtl1"] button') as HTMLButtonElement | null;
    expect(origBtn?.textContent?.toLowerCase()).toContain("original p.2");
    act(() => {
      origBtn?.click();
    });
    expect(openedPage).toBe(2);
  });

  it("renders diagram captions, deduplicated OCR text disclosure, fallback links, and captioned RTL tables", () => {
    let openedPage: number | null = null;
    const book: ReflowBook = {
      version: 12,
      bookId: "visual-flow",
      meta: { totalPages: 3, scanned: false, dir: "ltr", title: "Visual Book" },
      blocks: [
        {
          id: "fig1",
          page: 2,
          type: "image",
          visualKind: "diagram",
          imageUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2d8AAAAASUVORK5CYII=",
          width: 400,
          height: 250,
          alt: "Diagram 1: Heart valves",
          caption: "Diagram 1: Heart valves",
          ocrText: "Left Ventricle Right Atrium Aorta",
          ocrDir: "ltr",
          ocrConfidence: 0.91,
        },
        {
          id: "missing1",
          page: 3,
          type: "image",
          visualKind: "chart",
          width: 320,
          height: 180,
          alt: "Chart 2: Growth",
        },
        {
          id: "tbl1",
          page: 3,
          type: "table",
          caption: "جدول 1: نتائج",
          dir: "rtl",
          headerRows: 1,
          rows: [
            ["سال", "مقدار"],
            ["2025", "120"],
          ],
        },
      ],
      chapters: [],
    };

    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      root = createRoot(container!);
    });
    act(() => {
      root!.render(
        <PaginatedReader
          book={book}
          settings={{ ...DEFAULT_READER_SETTINGS, theme: "dark" }}
          highlights={[]}
          onOpenOriginalPage={(p) => {
            openedPage = p;
          }}
        />,
      );
    });

    const fig = container.querySelector('[data-block-id="fig1"]')!;
    expect(fig.getAttribute("data-visual-kind")).toBe("diagram");
    expect(fig.querySelector("figcaption")?.textContent).toContain("Diagram 1: Heart valves");
    expect(fig.querySelector("summary")?.textContent).toContain("Text in image (91%)");
    expect(fig.querySelector("details p")?.textContent).toBe("Left Ventricle Right Atrium Aorta");

    const missing = container.querySelector('[data-block-id="missing1"]')!;
    expect(missing.textContent).toContain("Chart unavailable in Flow view.");
    const viewBtn = missing.querySelector("button") as HTMLButtonElement | null;
    act(() => {
      viewBtn?.click();
    });
    expect(openedPage).toBe(3);

    const tbl = container.querySelector('[data-block-id="tbl1"]')!;
    expect(tbl.querySelector("figcaption")?.textContent).toContain("جدول 1");
    expect(tbl.querySelector("table")?.getAttribute("dir")).toBe("rtl");
    expect(tbl.querySelector("thead th")?.textContent).toBe("سال");
    expect(tbl.querySelector("tbody td")?.textContent).toBe("2025");
  });
});
