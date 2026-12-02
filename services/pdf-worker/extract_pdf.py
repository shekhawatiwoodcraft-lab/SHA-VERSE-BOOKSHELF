#!/usr/bin/env python3
"""
Isolated PDF-to-Flowing-Text Extraction & OCR Worker for SHA-VERSE: BOOKSHELF.

Supports:
  --healthcheck           Inspect available native packages (PyMuPDF, PIL, PaddleOCR, pytesseract)
  --input <pdf_path>      Extract semantic document bundle JSON to --output <json_path>

Never runs shell commands and strictly frees per-page pixmap/image buffers on each chunk
to process 500+ page books within bounded RAM.
"""

from __future__ import annotations

import argparse
import gc
import hashlib
import importlib.util
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple


def module_exists(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def run_healthcheck() -> Dict[str, Any]:
    has_fitz = module_exists("fitz")
    has_pil = module_exists("PIL")
    has_paddle = module_exists("paddleocr")
    has_pytesseract = module_exists("pytesseract")
    ocr_engines: List[str] = []
    if has_paddle:
        ocr_engines.append("paddleocr")
    if has_pytesseract:
        ocr_engines.append("pytesseract")

    return {
        "available": bool(has_fitz),
        "pymupdf": bool(has_fitz),
        "pillow": bool(has_pil),
        "ocrEngines": ocr_engines,
        "pythonVersion": sys.version.split()[0],
    }


RTL_RE = re.compile(r"[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]")
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
DEV_MARK_RE = re.compile(r"[\u093E-\u094D\u0962\u0963]")
LATIN_RE = re.compile(r"[A-Za-z]")
DAMAGED_RE = re.compile(r"[\uFFFD\uE000-\uF8FF\u25CC]")
COMPOUND_PREFIX_RE = re.compile(
    r"^(?:well|self|all|high|low|long|short|full|half|non|pre|post|sub|anti|multi|semi|inter|over|under|cross|open|real|up|out|ex|vice|co|re)$",
    re.I,
)


def normalize_edge_pattern(text: str) -> str:
    s = re.sub(r"\d+", "#", text)
    s = re.sub(r"\b[ivxlcdm]+\b", lambda m: "#" if len(m.group(0)) <= 5 else m.group(0), s, flags=re.I)
    return re.sub(r"\s+", " ", s).lower().strip()


def detect_lang_hint(text: str) -> Tuple[str, str]:
    clean = text.strip()
    if not clean:
        return "und", "ltr"
    dev = len(DEVANAGARI_RE.findall(clean))
    arb = len(RTL_RE.findall(clean))
    lat = len(LATIN_RE.findall(clean))
    tot = dev + arb + lat
    if tot == 0:
        return "und", "ltr"
    if arb > dev and arb >= tot * 0.25:
        is_urdu = bool(re.search(r"[پچژگٹڈڑںےہ]", clean))
        return ("ur" if is_urdu else "ar"), "rtl"
    if dev >= tot * 0.2 and lat >= tot * 0.2:
        return "hi-en", "ltr"
    if dev >= tot * 0.25:
        return "hi", "ltr"
    return "en", "ltr"


def preprocess_pil_image(img: Any) -> Any:
    from PIL import ImageEnhance, ImageFilter, ImageOps

    gray = img.convert("L")
    gray = ImageOps.autocontrast(gray, cutoff=2)
    gray = gray.filter(ImageFilter.MedianFilter(size=3))
    gray = ImageEnhance.Contrast(gray).enhance(1.35)
    return gray


def build_ocr_runner(lang_hint: str) -> Tuple[str, Optional[Any]]:
    if module_exists("paddleocr"):
        try:
            from paddleocr import PaddleOCR

            lang = "hi" if "hi" in lang_hint else "en"
            return "paddleocr", PaddleOCR(use_angle_cls=True, lang=lang, show_log=False)
        except Exception:
            pass
    if module_exists("pytesseract"):
        import pytesseract

        return "pytesseract", pytesseract
    return "none", None


def run_ocr_on_pixmap(
    pix: Any,
    engine_name: str,
    engine_obj: Any,
    lang_hint: str,
) -> List[Dict[str, Any]]:
    if engine_obj is None or not module_exists("PIL"):
        return []

    from PIL import Image

    mode = "RGBA" if pix.alpha else "RGB"
    img = Image.frombytes(mode, [pix.width, pix.height], pix.samples)
    processed = preprocess_pil_image(img)
    results: List[Dict[str, Any]] = []

    try:
        if engine_name == "paddleocr":
            import numpy as np

            arr = np.array(processed.convert("RGB"))
            ocr_out = engine_obj.ocr(arr, cls=True) or []
            for line_group in ocr_out:
                if not line_group:
                    continue
                for item in line_group:
                    if len(item) < 2:
                        continue
                    box, (txt, conf) = item[0], item[1]
                    clean = re.sub(r"\s+", " ", str(txt or "")).strip()
                    if not clean:
                        continue
                    xs = [p[0] for p in box]
                    ys = [p[1] for p in box]
                    results.append(
                        {
                            "text": clean,
                            "confidence": max(0.0, min(1.0, float(conf or 0.75))),
                            "bbox": [int(min(xs)), int(min(ys)), int(max(xs) - min(xs)), int(max(ys) - min(ys))],
                        }
                    )
        elif engine_name == "pytesseract":
            tess_lang = "hin+eng" if "hi" in lang_hint else ("urd+eng" if lang_hint == "ur" else "eng")
            raw_text = engine_obj.image_to_string(processed, lang=tess_lang) or ""
            for chunk in re.split(r"\n\s*\n", raw_text):
                clean = re.sub(r"\s+", " ", chunk).strip()
                if clean:
                    results.append({"text": clean, "confidence": 0.78})
    finally:
        img.close()
        processed.close()

    return results


def should_keep_hyphen(left: str, right: str) -> bool:
    m_l = re.search(r"([A-Za-zÀ-ÿ\u0900-\u097F-]+)-$", left.strip())
    m_r = re.match(r"^([A-Za-zÀ-ÿ\u0900-\u097F]+)", right.strip())
    if not m_l or not m_r:
        return False
    lw, rw = m_l.group(1), m_r.group(1)
    if re.search(r"[\u0900-\u097F]", lw) and re.search(r"[\u0900-\u097F]", rw):
        return len(lw) >= 2 and len(rw) >= 2
    if rw[:1].isupper() or "-" in lw or COMPOUND_PREFIX_RE.match(lw):
        return True
    return False


def extract_document(args: argparse.Namespace) -> None:
    import fitz

    started_at = time.time()
    with open(args.input, "rb") as f:
        pdf_bytes = f.read()
    source_hash = hashlib.sha256(pdf_bytes).hexdigest()

    try:
        doc = fitz.open(args.input)
    except Exception as exc:
        raise RuntimeError(f"PDF_CORRUPT: {exc}")

    if doc.is_encrypted:
        if not doc.authenticate(""):
            raise PermissionError("PDF_PASSWORD_PROTECTED: PDF requires a password.")

    total_pages = max(1, doc.page_count)
    meta = doc.metadata or {}
    title = (args.title or meta.get("title") or "Untitled Document").strip() or "Untitled Document"
    author = (args.author or meta.get("author") or "").strip() or None
    toc = doc.get_toc(simple=True) or []
    outline_by_page: Dict[int, str] = {}
    for _lvl, t, pno in toc:
        if pno and pno not in outline_by_page and t:
            outline_by_page[int(pno)] = str(t).strip()

    ocr_engine_name, ocr_engine_obj = build_ocr_runner(args.lang or "auto") if args.enable_ocr else ("none", None)

    raw_pages: List[Dict[str, Any]] = []
    font_sizes: List[float] = []

    for p_idx in range(total_pages):
        page = doc.load_page(p_idx)
        page_num = p_idx + 1
        rect = page.rect
        pw = float(rect.width or 612.0)
        ph = float(rect.height or 792.0)

        text_dict = page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)
        lines: List[Dict[str, Any]] = []
        for blk in text_dict.get("blocks", []):
            if blk.get("type") != 0:
                continue
            for ln in blk.get("lines", []):
                spans = ln.get("spans", [])
                if not spans:
                    continue
                txt = "".join(str(sp.get("text", "")) for sp in spans).strip()
                if not txt:
                    continue
                bbox = ln.get("bbox", [0, 0, pw, 12])
                avg_size = sum(float(sp.get("size", 12)) for sp in spans) / max(1, len(spans))
                is_bold = any(bool(sp.get("flags", 0) & 16) or "bold" in str(sp.get("font", "")).lower() for sp in spans)
                is_italic = any(bool(sp.get("flags", 0) & 2) or "italic" in str(sp.get("font", "")).lower() for sp in spans)
                font_sizes.append(avg_size)
                lines.append(
                    {
                        "text": re.sub(r"\s+", " ", txt),
                        "x": float(bbox[0]),
                        "y_top": float(bbox[1]),
                        "right": float(bbox[2]),
                        "y_bottom": float(bbox[3]),
                        "size": avg_size,
                        "bold": is_bold,
                        "italic": is_italic,
                    }
                )

        joined = " ".join(l["text"] for l in lines)
        non_ws = len(re.sub(r"\s+", "", joined))
        image_count = len(page.get_images(full=False))
        damaged_count = len(DAMAGED_RE.findall(joined))
        damage_ratio = damaged_count / max(1, len(joined))

        dev_chars = len(DEVANAGARI_RE.findall(joined))
        dev_broken = dev_chars >= 40 and (len(DEV_MARK_RE.findall(joined)) / max(1, dev_chars)) < 0.15

        needs_ocr = (non_ws < 25 and image_count > 0) or damage_ratio > 0.03 or dev_broken
        ocr_paras: List[Dict[str, Any]] = []
        if needs_ocr and args.enable_ocr and ocr_engine_obj is not None:
            pix = page.get_pixmap(dpi=args.dpi, alpha=False)
            try:
                ocr_paras = run_ocr_on_pixmap(pix, ocr_engine_name, ocr_engine_obj, args.lang or "auto")
            finally:
                pix = None

        raw_pages.append(
            {
                "page": page_num,
                "pw": pw,
                "ph": ph,
                "lines": lines,
                "image_count": image_count,
                "needs_ocr": needs_ocr,
                "ocr_paras": ocr_paras,
                "damaged": damage_ratio > 0.03 or dev_broken,
            }
        )

        if page_num % 25 == 0:
            gc.collect()

    body_size = sorted(font_sizes)[len(font_sizes) // 2] if font_sizes else 12.0

    # Two-pass running header/footer detection across edges
    edge_counts: Dict[str, int] = {}
    for rp in raw_pages:
        ph = rp["ph"]
        seen_on_page = set()
        for ln in rp["lines"]:
            near_top = ln["y_top"] < ph * 0.13
            near_bot = ln["y_bottom"] > ph * 0.89
            if not (near_top or near_bot):
                continue
            t = ln["text"].strip()
            if len(t) > 90 or ln["size"] >= body_size * 1.28:
                continue
            key = normalize_edge_pattern(t)
            if key and key not in seen_on_page:
                seen_on_page.add(key)
                edge_counts[key] = edge_counts.get(key, 0) + 1

    blocks: List[Dict[str, Any]] = []
    page_classifications: List[Dict[str, Any]] = []
    removed_headers = 0
    removed_footers = 0
    dehyphen_count = 0
    ocr_pages = 0
    rasterized_pages = 0
    digital_pages = 0
    low_conf_pages: List[int] = []
    seq = 0

    def next_id() -> str:
        nonlocal seq
        bid = f"v{args.version}_b{seq}"
        seq += 1
        return bid

    for rp in raw_pages:
        pno = rp["page"]
        ph = rp["ph"]
        pw = rp["pw"]
        lines = rp["lines"]

        if rp["needs_ocr"] and rp["ocr_paras"]:
            ocr_pages += 1
            for op in rp["ocr_paras"]:
                _, direction = detect_lang_hint(op["text"])
                conf = float(op["confidence"])
                if conf < 0.65 and pno not in low_conf_pages:
                    low_conf_pages.append(pno)
                blocks.append(
                    {
                        "id": next_id(),
                        "page": pno,
                        "type": "paragraph",
                        "text": op["text"],
                        "dir": direction,
                        **({"bbox": op["bbox"]} if op.get("bbox") else {}),
                        "confidence": round(conf, 3),
                        **({"lowConfidence": True} if conf < 0.65 else {}),
                        "ocrEngine": ocr_engine_name,
                        "sourceType": "ocr",
                    }
                )
            page_classifications.append(
                {
                    "page": pno,
                    "classification": "scanned",
                    "decision": "ocr",
                    "columns": 1,
                    "hasImages": rp["image_count"] > 0,
                    "hasTables": False,
                    "scriptProfile": args.lang or "en",
                    "confidence": 0.85,
                }
            )
            continue

        kept: List[Dict[str, Any]] = []
        for ln in lines:
            near_top = ln["y_top"] < ph * 0.13
            near_bot = ln["y_bottom"] > ph * 0.89
            t = ln["text"].strip()
            if near_top or near_bot:
                is_folio = bool(re.match(r"^(?:[ivxlcdm\d\s\-—–.()\[\]]+|page\s+\d+)$", t, re.I)) and len(t) <= 14
                key = normalize_edge_pattern(t)
                seen = edge_counts.get(key, 0)
                if (is_folio or seen >= 2) and ln["size"] < body_size * 1.28 and len(t) <= 90:
                    if near_top:
                        removed_headers += 1
                    else:
                        removed_footers += 1
                    continue
            kept.append(ln)

        if not kept:
            rasterized_pages += 1
            if pno not in low_conf_pages:
                low_conf_pages.append(pno)
            page_classifications.append(
                {
                    "page": pno,
                    "classification": "scanned" if rp["image_count"] > 0 else "unreadable",
                    "decision": "raster_fallback",
                    "columns": 1,
                    "hasImages": rp["image_count"] > 0,
                    "hasTables": False,
                    "scriptProfile": "und",
                    "confidence": 0.0,
                }
            )
            continue

        digital_pages += 1
        # Column ordering: top-to-bottom within left column then right column if 2-col detected
        left_col = [l for l in kept if l["right"] <= pw * 0.54]
        right_col = [l for l in kept if l["x"] >= pw * 0.46]
        is_two_col = len(left_col) >= 3 and len(right_col) >= 3 and (len(left_col) + len(right_col) >= len(kept) * 0.85)
        ordered = (
            sorted(left_col, key=lambda l: l["y_top"]) + sorted(right_col, key=lambda l: l["y_top"])
            if is_two_col
            else sorted(kept, key=lambda l: l["y_top"])
        )

        # Group lines into semantic paragraphs/headings
        group: List[Dict[str, Any]] = []

        def flush_group() -> None:
            nonlocal dehyphen_count
            if not group:
                return
            joined_text = ""
            for part in group:
                t = part["text"]
                if not joined_text:
                    joined_text = t
                elif joined_text.endswith("-") and re.match(r"^[a-zA-Z\u0900-\u097F]", t):
                    if should_keep_hyphen(joined_text, t):
                        joined_text += t
                    else:
                        joined_text = joined_text[:-1] + t
                        dehyphen_count += 1
                else:
                    joined_text += " " + t
            joined_text = re.sub(r"\s+", " ", joined_text).strip()
            if not joined_text:
                group.clear()
                return
            _, direction = detect_lang_hint(joined_text)
            g_size = sorted(p["size"] for p in group)[len(group) // 2]
            is_heading = (
                len(joined_text) <= 140
                and len(group) <= 3
                and (g_size / max(1.0, body_size) >= 1.18 or any(p["bold"] for p in group))
                and not joined_text.endswith(".")
            )
            if is_heading:
                lvl = 1 if g_size / max(1.0, body_size) >= 1.7 else (2 if g_size / max(1.0, body_size) >= 1.3 else 3)
                blocks.append(
                    {
                        "id": next_id(),
                        "page": pno,
                        "type": "heading",
                        "level": lvl,
                        "text": joined_text,
                        "dir": direction,
                        "confidence": 0.99,
                        "ocrEngine": "pymupdf-layout",
                        "sourceType": "digital",
                    }
                )
            else:
                blocks.append(
                    {
                        "id": next_id(),
                        "page": pno,
                        "type": "paragraph",
                        "text": joined_text,
                        "dir": direction,
                        "subtype": "body",
                        "confidence": 0.99,
                        "ocrEngine": "pymupdf-layout",
                        "sourceType": "digital",
                    }
                )
            group.clear()

        for ln in ordered:
            if not group:
                group.append(ln)
                continue
            prev = group[-1]
            vgap = ln["y_top"] - prev["y_bottom"]
            if vgap < 0 or vgap > prev["size"] * 1.45 or abs(ln["size"] - prev["size"]) > 1.8:
                flush_group()
            group.append(ln)
        flush_group()

        lang_hint, _ = detect_lang_hint(" ".join(l["text"] for l in ordered))
        page_classifications.append(
            {
                "page": pno,
                "classification": "digital",
                "decision": "digital_text",
                "columns": 2 if is_two_col else 1,
                "hasImages": rp["image_count"] > 0,
                "hasTables": False,
                "scriptProfile": lang_hint,
                "confidence": 0.99,
            }
        )

    if not blocks:
        blocks.append(
            {
                "id": next_id(),
                "page": 1,
                "type": "paragraph",
                "text": "No readable text could be extracted from this PDF page stream.",
                "dir": "ltr",
                "confidence": 0.0,
                "lowConfidence": True,
                "ocrEngine": "pymupdf-layout",
                "sourceType": "digital",
            }
        )

    raw_chapters: List[Dict[str, Any]] = []
    if toc:
        for idx, (lvl, t, pno) in enumerate(toc):
            b_idx = next((bi for bi, b in enumerate(blocks) if b["page"] >= int(pno or 1)), 0)
            raw_chapters.append(
                {
                    "id": f"ch_{idx + 1}",
                    "title": str(t).strip() or f"Chapter {idx + 1}",
                    "blockIndex": b_idx,
                    "page": max(1, int(pno or 1)),
                    "level": min(2, max(0, int(lvl) - 1)),
                }
            )
    else:
        for bi, b in enumerate(blocks):
            if b["type"] == "heading" and b["level"] <= 2:
                raw_chapters.append(
                    {
                        "id": f"ch_{len(raw_chapters) + 1}",
                        "title": b["text"][:80],
                        "blockIndex": bi,
                        "page": b["page"],
                        "level": b["level"] - 1,
                    }
                )

    if not raw_chapters:
        raw_chapters = [{"id": "ch_1", "title": "Document", "blockIndex": 0, "page": blocks[0]["page"], "level": 0}]
    raw_chapters.sort(key=lambda c: c["blockIndex"])
    if raw_chapters[0]["blockIndex"] > 0:
        raw_chapters.insert(0, {"id": "ch_front", "title": "Opening Pages", "blockIndex": 0, "page": blocks[0]["page"], "level": 0})

    chapters: List[Dict[str, Any]] = []
    manifest_chapters: List[Dict[str, Any]] = []
    for ci, cur in enumerate(raw_chapters):
        start_idx = cur["blockIndex"]
        end_idx = raw_chapters[ci + 1]["blockIndex"] if ci + 1 < len(raw_chapters) else len(blocks)
        ch_blocks = blocks[start_idx:end_idx]
        s_page = ch_blocks[0]["page"] if ch_blocks else cur["page"]
        e_page = ch_blocks[-1]["page"] if ch_blocks else total_pages
        chapters.append(
            {
                "documentId": args.document_version_id,
                "versionNumber": args.version,
                "chapterId": cur["id"],
                "chapterOrder": ci,
                "title": cur["title"],
                "level": cur["level"],
                "startPage": s_page,
                "endPage": e_page,
                "blocks": ch_blocks,
                "charCount": sum(len(b.get("text", "")) for b in ch_blocks),
                "searchText": "\n".join([cur["title"]] + [b.get("text", "") for b in ch_blocks]),
            }
        )
        manifest_chapters.append(
            {
                "chapterId": cur["id"],
                "chapterOrder": ci,
                "title": cur["title"],
                "level": cur["level"],
                "startPage": s_page,
                "endPage": e_page,
                "blockIndex": start_idx,
                "blockCount": len(ch_blocks),
            }
        )

    page_to_block: Dict[str, str] = {}
    for b in blocks:
        pk = str(b["page"])
        if pk not in page_to_block:
            page_to_block[pk] = b["id"]

    primary_lang, doc_dir = detect_lang_hint(" ".join(b.get("text", "") for b in blocks[:40]))
    quality_report = {
        "digitalPages": digital_pages,
        "ocrPages": ocr_pages,
        "rasterizedPages": rasterized_pages,
        "removedHeadersCount": removed_headers,
        "removedFootersCount": removed_footers,
        "dehyphenatedWordsCount": dehyphen_count,
        "avgConfidence": round(sum(float(b.get("confidence", 1.0)) for b in blocks) / max(1, len(blocks)), 3),
        "lowConfidencePages": low_conf_pages,
        "warnings": [],
        "processingDurationMs": max(1, int((time.time() - started_at) * 1000)),
        **({"pageClassifications": page_classifications} if len(page_classifications) <= 200 else {}),
    }

    bundle = {
        "manifest": {
            "documentId": args.document_version_id,
            "bookId": args.book_id,
            "versionNumber": args.version,
            "schemaVersion": 1,
            "status": "completed",
            "primaryLanguage": primary_lang if primary_lang != "und" else "en",
            "direction": doc_dir,
            "totalPages": total_pages,
            "totalChapters": len(chapters),
            "totalBlocks": len(blocks),
            "qualityReport": quality_report,
            "chapters": manifest_chapters,
            "pageToBlockMap": page_to_block,
        },
        "chapters": chapters,
        "allBlocks": blocks,
        "qualityReport": quality_report,
        "pageClassifications": page_classifications,
        "sourceHash": source_hash,
        "sourceType": "scanned" if ocr_pages == total_pages else ("mixed" if ocr_pages + rasterized_pages > 0 else "digital"),
        "ocrUsed": ocr_pages > 0,
        "title": title,
        **({"author": author} if author else {}),
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, "w", encoding="utf-8") as out_f:
        json.dump(bundle, out_f, ensure_ascii=False)


def main() -> None:
    parser = argparse.ArgumentParser(description="SHA-VERSE Python PDF Extraction Worker")
    parser.add_argument("--healthcheck", action="store_true")
    parser.add_argument("--input", type=str)
    parser.add_argument("--output", type=str)
    parser.add_argument("--book-id", type=str, default="book")
    parser.add_argument("--document-version-id", type=str, default="doc-v1")
    parser.add_argument("--version", type=int, default=1)
    parser.add_argument("--title", type=str, default="")
    parser.add_argument("--author", type=str, default="")
    parser.add_argument("--lang", type=str, default="auto")
    parser.add_argument("--dpi", type=int, default=220)
    parser.add_argument("--enable-ocr", action="store_true")
    args = parser.parse_args()

    if args.healthcheck:
        print(json.dumps(run_healthcheck()))
        return

    if not args.input or not args.output:
        parser.error("--input and --output are required when not running --healthcheck")

    extract_document(args)
    print(json.dumps({"ok": True, "output": args.output}))


if __name__ == "__main__":
    main()
