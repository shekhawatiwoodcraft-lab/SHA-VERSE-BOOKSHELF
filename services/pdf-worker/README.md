# SHA-VERSE: BOOKSHELF — Isolated Python PDF Worker

Optional high-throughput extraction & OCR worker powered by **PyMuPDF (`fitz`)**, **Pillow**, and **PaddleOCR / Tesseract (`pytesseract`)**.

The Node backend invokes `extract_pdf.py` asynchronously via `pythonWorkerClient.ts` when PyMuPDF is available (`--healthcheck` returns `"available": true`), and automatically falls back to the in-process TypeScript + `pdfjs-dist` + `tesseract.js` Node worker pipeline whenever native Python dependencies are absent.

## Setup (Production / Worker Container)

```bash
python3 -m pip install -r services/pdf-worker/requirements.txt
# Optional system Tesseract + Hindi/Urdu language packs:
# apt-get install -y tesseract-ocr tesseract-ocr-hin tesseract-ocr-urd poppler-utils
```

## Healthcheck

```bash
python3 services/pdf-worker/extract_pdf.py --healthcheck
```
