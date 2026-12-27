import test from "node:test";
import assert from "node:assert/strict";
import { BOOK_CATEGORIES } from "../../../lib/constants/bookshelf";
import {
  buildAutoDescription,
  detectCategory,
  detectLanguage,
  extractTitleAuthorFromPageLines,
  formatDisplayTitle,
  hasReadableDescriptionProse,
  isJunkMetadataValue,
  isLetterSpacedText,
  isSupportedBookUploadFile,
  MAX_BULK_BOOKS,
  parseTitleAndAuthorFromFilename,
  repairPdfDescriptionArtifacts,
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

test("buildAutoDescription strips aliceandbooks/colophon/letter-spaced text for Twas the Night before Christmas", () => {
  const sample =
    "'T W A S T H E N I G H T B E F O R E C H R I S T M A S C L E M E N T C L A R K E M O O R E P U B L I S H E D : 1 8 2 3 S O U R C E : P R O J E C T G U T E N B E R G A V I S I T F R O M S T . N I C H O L A S I L L U S T R A T O R : J E S S I E W I L C O X S M I T H E D I T I O N : H O U G H T O N M I F F L I N C O M P A N Y , B O S T O N , 1 9 1 2 This book has been downloaded from www.aliceandbooks.com . You fi nd many more public domain books in our website";

  assert.equal(isLetterSpacedText(sample), true);
  assert.equal(
    hasReadableDescriptionProse({
      sampleText: sample,
      title: "Twas the Night before Christmas",
      author: "Clement Clarke Moore",
    }),
    false
  );

  const desc = buildAutoDescription({
    title: "Twas the Night before Christmas: A Visit from St. Nicholas",
    author: "Clement Clarke Moore",
    sampleText: sample,
    pages: 24,
    language: "English",
    category: "Poetry",
  });

  assert.equal(
    desc,
    "Twas the Night before Christmas: A Visit from St. Nicholas by Clement Clarke Moore (Poetry • English • 24 pages)."
  );
  assert.ok(!desc.toLowerCase().includes("aliceandbooks"));
  assert.ok(!desc.includes("fi nd"));
});

test("buildAutoDescription cleans Black Beauty spaced cover/heading and repairs split fi ligature", () => {
  const sample = [
    "B L A C K B E A U T Y A N N A S E W E L L P U B L I S H E D : 1 8 7 7 S O U R C E : S T A N D A R D E B O O K S This book has been downloaded from www.aliceandbooks.com . You fi nd many more public domain books in our website",
    "I M Y E A R L Y H O M E The fi rst place that I can well remember was a large pleasant meadow with a pond of clear water in it. Some shady trees leaned over it, and rushes and water-lilies grew at the deep end.",
  ].join("\n\n");

  const desc = buildAutoDescription({
    title: "Black Beauty",
    author: "Anna Sewell",
    sampleText: sample,
    pages: 210,
    language: "English",
    category: "Fiction",
  });

  assert.equal(
    desc,
    "The first place that I can well remember was a large pleasant meadow with a pond of clear water in it. Some shady trees leaned over it, and rushes and water-lilies grew at the deep end."
  );
  assert.ok(!desc.includes("B L A C K"));
  assert.ok(!desc.includes("M Y E A R L Y"));
  assert.ok(!desc.includes("fi rst"));
  assert.ok(!desc.toLowerCase().includes("aliceandbooks"));
});

test("buildAutoDescription drops Alice in Wonderland colophon-only block cleanly", () => {
  const sample =
    "A L I C E ' S A D V E N T U R E S I N W O N D E R L A N D L E W I S C A R R O L L P U B L I S H E D I N : 1 8 6 5 S O U R C E : W I K I S O U R C E This book has been downloaded from www.aliceandbooks.com .";

  const desc = buildAutoDescription({
    title: "Alice's Adventures in Wonderland",
    author: "Lewis Carroll",
    sampleText: sample,
    pages: 120,
    language: "English",
    category: "Fiction",
  });

  assert.equal(
    desc,
    "Alice's Adventures in Wonderland by Lewis Carroll (Fiction • English • 120 pages)."
  );
});

test("buildAutoDescription rejects broken Hindi NCERT copyright page with tofu glyph and ISBN", () => {
  const brokenHindi = [
    "सुनो कहानी उच्च प् ा थमिक स् तर के म िए मह ं दी की पूरक पुस्तक",
    "प् थ ि संस् क रण ISBN 978-93-5007-315-5 जून 2015 ज वे ष् ठ 1937 सर ा वा म थकार सुर म ष ि त पुन िुवा द्र ण ⍰ प्र काशक की पूर्व अनुमित के म बना इस प्र काशन के म कसी भाग को छापना तथा जुलाई 2019 श् ाण 1941 इलेक्ट्रॉ म नकी, फोटोप्र मतम ल मप , म रक म ्रॉ ग अथ व र ा म कसी अन्य मरम ा से पुनः प्र य ोग पद्ध मत द् ा रा उसका संग्रहण अथ र ा प्र चारण रम ा वत है।",
  ].join("\n\n");

  const desc = buildAutoDescription({
    title: "सुनो कहानी",
    author: "",
    sampleText: brokenHindi,
    pages: 57,
    language: "Hindi",
    category: "Fiction",
  });

  assert.equal(desc, "सुनो कहानी (Fiction • Hindi • 57 pages).");
  assert.ok(!desc.includes("ISBN"));
  assert.ok(!desc.includes("⍰"));
  assert.ok(!desc.includes("Unknown Author"));
});

test("buildAutoDescription humanizes hyphenated slug titles, omits Unknown Author, and detects Urdu title hint over watermark", () => {
  assert.equal(formatDisplayTitle("Faizan-e-junaid-baghdadi"), "Faizan-e-Junaid-Baghdadi");
  assert.equal(repairPdfDescriptionArtifacts("You fi nd the fi rst of fi ce and di ffi cult fl ow ."), "You find the first office and difficult flow.");
  assert.equal(repairPdfDescriptionArtifacts("Enjoy Wi-Fi access and sci-fi books"), "Enjoy Wi-Fi access and sci-fi books");

  assert.equal(
    detectLanguage("Downloaded from www.example.com — 31 pages", "en", "Faizan-e-junaid-baghdadi"),
    "Urdu"
  );

  const desc = buildAutoDescription({
    title: "Faizan-e-junaid-baghdadi",
    author: "Unknown Author",
    sampleText: "",
    pages: 31,
    language: "Urdu",
    category: "Religion",
  });

  assert.equal(desc, "Faizan-e-Junaid-Baghdadi (Religion • Urdu • 31 pages).");
  assert.ok(!desc.includes("Unknown Author"));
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

