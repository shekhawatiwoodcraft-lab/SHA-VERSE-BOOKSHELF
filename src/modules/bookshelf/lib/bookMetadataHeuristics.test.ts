import test from "node:test";
import assert from "node:assert/strict";
import { BOOK_CATEGORIES } from "../../../lib/constants/bookshelf";
import {
  buildAutoDescription,
  detectCategory,
  detectLanguage,
  extractTitleAuthorFromPageLines,
  isJunkMetadataValue,
  isSupportedBookUploadFile,
  MAX_BULK_BOOKS,
  parseTitleAndAuthorFromFilename,
  validateBulkFileSelection,
} from "./bookMetadataHeuristics";

test("parseTitleAndAuthorFromFilename parses Title - Author, Title by Author, and cleans watermarks", () => {
  assert.deepEqual(parseTitleAndAuthorFromFilename("Atomic Habits - James Clear (z-lib.org).pdf"), {
    title: "Atomic Habits",
    author: "James Clear",
  });
  assert.deepEqual(parseTitleAndAuthorFromFilename("Deep Work by Cal Newport.epub"), {
    title: "Deep Work",
    author: "Cal Newport",
  });
  assert.deepEqual(parseTitleAndAuthorFromFilename("[O'Reilly] learning_typescript_2024 (2024).pdf"), {
    title: "Learning Typescript 2024",
    author: "",
  });
});

test("isJunkMetadataValue rejects Word/Scanner/OS boilerplate while keeping real titles", () => {
  assert.equal(isJunkMetadataValue("Microsoft Word - Document1.docx"), true);
  assert.equal(isJunkMetadataValue("CamScanner 02-11-2025"), true);
  assert.equal(isJunkMetadataValue("Untitled"), true);
  assert.equal(isJunkMetadataValue("Admin"), true);
  assert.equal(isJunkMetadataValue("The Pragmatic Programmer"), false);
  assert.equal(isJunkMetadataValue("Andrew Hunt"), false);
});

test("extractTitleAuthorFromPageLines selects largest font lines for title and finds byline author", () => {
  const result = extractTitleAuthorFromPageLines([
    {
      pageNumber: 1,
      lines: [
        { text: "CLEAN", fontSize: 32 },
        { text: "ARCHITECTURE", fontSize: 32 },
        { text: "A Craftsman's Guide to Software Structure", fontSize: 16 },
        { text: "by Robert C. Martin", fontSize: 18 },
      ],
    },
  ]);
  assert.equal(result.title, "Clean Architecture");
  assert.equal(result.author, "Robert C. Martin");
});

test("detectLanguage detects English, Hindi, Urdu, Arabic, Spanish, Japanese accurately even against bogus metadata", () => {
  assert.equal(
    detectLanguage(
      "यह पुस्तक जीवन के सिद्धांतों और सफलता के मार्ग को स्पष्ट करती है। मनुष्य को निरंतर प्रयास करना चाहिए।",
      "en"
    ),
    "Hindi"
  );
  assert.equal(
    detectLanguage(
      "یہ کتاب اردو ادب اور شاعری کے بارے میں ہے اور اس میں بہت سے مضامین شامل ہیں جو پڑھنے والوں کے لیے مفید ہیں۔",
      "en"
    ),
    "Urdu"
  );
  assert.equal(
    detectLanguage(
      "El conocimiento científico y la historia de las civilizaciones humanas muestran cómo el progreso transforma el mundo para todos.",
      null
    ),
    "Spanish"
  );
  assert.equal(
    detectLanguage(
      "Software engineering focuses on building reliable, maintainable systems with clear interfaces and thorough automated testing.",
      "en-US"
    ),
    "English"
  );
  // Scanned PDF with zero embedded text and transliterated Urdu filename/title
  assert.equal(detectLanguage("", null, "TAKMEEL_UL_HAJAH_VOL_01"), "Urdu");
  assert.equal(detectLanguage("", "en", "Faizan-e-Sunnat"), "Urdu");
  assert.equal(detectLanguage("", null, "Suno Kahani"), "Hindi");
  assert.equal(detectLanguage("", null, "Tafsir Ibn Kathir"), "Arabic");
});

test("detectCategory classifies books accurately across categories", () => {
  assert.equal(
    detectCategory({
      title: "Learning TypeScript & React Microservices",
      description: "A practical guide to full-stack web development and software architecture.",
    }),
    "Technology"
  );
  assert.equal(
    detectCategory({
      title: "Tafsir & Seerah Studies",
      description: "Detailed commentary on the Quran and Hadith.",
    }),
    "Religion"
  );
  assert.equal(
    detectCategory({
      title: "Diwan-e-Ghalib",
      subjects: ["Urdu Poetry", "Ghazal"],
    }),
    "Poetry"
  );
  assert.equal(
    detectCategory({
      title: "Quantum Mechanics Fundamentals",
      description: "Physics, wave functions, thermodynamics, and relativity experiments.",
    }),
    "Science"
  );
});

test("buildAutoDescription skips TOC/copyright boilerplate and extracts clean paragraphs", () => {
  const sample = [
    "Copyright © 2024 Example Press. All rights reserved.",
    "Chapter 1 ..... 12\nChapter 2 ..... 28",
    "Modern software teams succeed when architecture remains adaptable and easy to verify. This book walks step by step through modular design principles used in large-scale systems.",
  ].join("\n\n");

  const desc = buildAutoDescription({
    title: "Modular Systems",
    author: "Jane Doe",
    sampleText: sample,
    pages: 240,
    language: "English",
    category: "Technology",
  });

  assert.ok(desc.includes("Modern software teams succeed"));
  assert.ok(!desc.includes("All rights reserved"));
  assert.ok(!desc.includes("....."));
});

test("buildAutoDescription rejects broken Devanagari CMap text and uses clean fallback metadata", () => {
  const brokenSample = [
    "सुनो कहानी उच्च प् ाथमिक स् तर के म िए मह ं दी की पूरक पुस्तक",
    "प् थ मि संस ् क रण ISBN 978-93-5007-315-5 जून 2015 ज् वे ष ् ठ 1937 सर ा वा म धकार",
  ].join("\n\n");

  const desc = buildAutoDescription({
    title: "सुनो कहानी",
    author: "NCERT",
    sampleText: brokenSample,
    pages: 57,
    language: "Hindi",
    category: "Fiction",
  });

  assert.equal(desc, "सुनो कहानी by NCERT (Fiction • Hindi • 57 pages).");
});

test("validateBulkFileSelection enforces max 20 books, file size, PDF-only format, and dedupe", () => {
  const mkFile = (name: string, size = 1024, type?: string) =>
    ({ name, size, type } as unknown as File);

  assert.equal(isSupportedBookUploadFile(mkFile("Book.pdf", 100)), true);
  assert.equal(isSupportedBookUploadFile(mkFile("Book.PDF", 100, "application/pdf")), true);
  assert.equal(isSupportedBookUploadFile(mkFile("Book.epub", 100, "application/epub+zip")), false);
  assert.equal(isSupportedBookUploadFile(mkFile("Book.html", 100, "text/html")), false);
  assert.equal(isSupportedBookUploadFile(mkFile("disguised.pdf", 100, "text/html")), false);

  const files25 = Array.from({ length: 25 }, (_, i) => mkFile(`Book_${i + 1}.pdf`, 2048));
  const res = validateBulkFileSelection([], files25);
  assert.equal(res.accepted.length, MAX_BULK_BOOKS);
  assert.equal(res.cappedCount, 5);

  const dupAndBad = validateBulkFileSelection(
    [{ name: "Book_1.pdf", size: 2048 }],
    [
      mkFile("Book_1.pdf", 2048),
      mkFile("virus.exe", 500),
      mkFile("empty.pdf", 0),
      mkFile("Book_2.epub", 4096),
      mkFile("Book_3.html", 4096),
      mkFile("Book_4.pdf", 4096),
    ]
  );
  assert.equal(dupAndBad.accepted.length, 1);
  assert.equal(dupAndBad.accepted[0].name, "Book_4.pdf");
  assert.equal(dupAndBad.rejectedReasons.length, 5);
});

test("BOOK_CATEGORIES provides more than 250 unique, well-formed categories while keeping core 16 first", () => {
  assert.ok(BOOK_CATEGORIES.length > 250, `Expected >250 categories, got ${BOOK_CATEGORIES.length}`);

  const normalized = BOOK_CATEGORIES.map((c) => c.trim().toLowerCase());
  assert.equal(new Set(normalized).size, BOOK_CATEGORIES.length, "Categories must be unique");
  assert.ok(
    BOOK_CATEGORIES.every((c) => c.trim().length >= 2 && c.trim() === c),
    "Every category must be cleanly trimmed and non-empty",
  );

  const original16 = [
    "Fiction", "Self-Help", "Education", "Comic", "Biography", "Science",
    "Motivational", "Business", "Health", "Travel", "Cooking", "Poetry",
    "Religion", "Technology", "History", "Art",
  ];
  assert.deepEqual(BOOK_CATEGORIES.slice(0, original16.length), original16);
});

