<!-- Written by scripts/engine.mjs from manifest.json. Do not edit. -->

# Libraries and built engines

Everything in this folder ends up in the page. The files come from npm packages with fixed versions, or
are built from the `engine-…` folders. [CONTRIBUTING.md](../CONTRIBUTING.md#changing-an-engine)
tells how to build them again. The full licence texts are in the files that end in `licences.txt`.

| File | Part | Version | Licence |
| --- | --- | --- | --- |
| `pdf/pdfjs.js` | [pdf.js](https://github.com/mozilla/pdf.js) | 6.5.438 | Apache-2.0 |
| `pdf/pdfjs-worker.js` | [pdf.js](https://github.com/mozilla/pdf.js) | 6.5.438 | Apache-2.0 |
| `pdf/pdfjs-wasm.bin` | [pdf.js decoders](https://github.com/mozilla/pdf.js) | 6.5.438 | Apache-2.0, BSD-2-Clause (OpenJPEG), BSD-3-Clause (PDFium JBIG2), MIT (qcms), CC0-1.0 (colour profile) |
| `pdf/pdfjs-fonts.bin` | [Foxit fonts, from pdf.js](https://github.com/mozilla/pdf.js) | 6.5.438 | BSD-3-Clause |
| `pdf/pdfjs-cmaps.bin` | [Adobe character maps, from pdf.js](https://github.com/mozilla/pdf.js) | 6.5.438 | BSD-3-Clause |
| `pdf/engine.js` | [PDF engine, with a fork of pdf-lib](https://github.com/cantoo-scribe/pdf-lib) | @cantoo/pdf-lib 2.11.1, fflate 0.8.4 | MIT |
| `pdf/qpdf.wasm` | [qpdf](https://github.com/qpdf/qpdf) | 12.2.0 (wrapper 0.3.1) | Apache-2.0 (qpdf), ISC (wrapper) |
| `pdf/pdfium.js` | [PDFium loader](https://github.com/embedpdf/embed-pdf-viewer) | 2.15.1 | MIT |
| `pdf/pdfium.wasm` | [PDFium](https://pdfium.googlesource.com/pdfium) | 2.15.1 | BSD-3-Clause and Apache-2.0 |
| `image/engine.js` | Picture engine, with gifenc, fflate and the jSquash loaders | gifenc 1.0.3, fflate 0.8.4 | MIT, Apache-2.0 |
| `image/mozjpeg_enc.wasm` | [MozJPEG, writing](https://github.com/jamsinclair/jSquash) | 1.6.0 | IJG, BSD-3-Clause, zlib (MozJPEG); Apache-2.0 (build) |
| `image/mozjpeg_dec.wasm` | [MozJPEG, reading](https://github.com/jamsinclair/jSquash) | 1.6.0 | IJG, BSD-3-Clause, zlib (MozJPEG); Apache-2.0 (build) |
| `image/webp_enc.wasm` | [libwebp](https://github.com/jamsinclair/jSquash) | 1.5.0 | BSD-3-Clause (libwebp); Apache-2.0 (build) |
| `image/oxipng.wasm` | [OxiPNG](https://github.com/jamsinclair/jSquash) | 2.3.0 | MIT (OxiPNG); Apache-2.0 (build) |
| `image/libheif.wasm` | [libheif](https://github.com/strukturag/libheif) | 1.23.7 | LGPL-3.0 (libheif, libde265), unmodified and replaceable |
| `image/libheif.js` | [libheif loader](https://github.com/catdad-experiments/libheif-js) | 1.23.7 | LGPL-3.0 (libheif, libde265), unmodified and replaceable |
| `image/licences.txt` | Licences of the picture parts |  |  |
| `pdf/licences.txt` | Licences of the PDF parts |  |  |
| `office/engine.js` | Document engine, with bidi-js, marked, DOMPurify and fflate | bidi-js 1.1.0, marked 18.4.4, dompurify 3.5.2, fflate 0.8.4 | MIT; DOMPurify MPL-2.0 or Apache-2.0 |
| `office/harfbuzz.wasm` | [HarfBuzz, shaping text](https://github.com/harfbuzz/harfbuzzjs) | harfbuzzjs 1.6.4 | MIT |
| `office/harfbuzz-subset.wasm` | [HarfBuzz, reducing fonts](https://github.com/harfbuzz/harfbuzzjs) | harfbuzzjs 1.6.4 | MIT |
| `office/fonts-arial.bin` | [Arimo, stands in for Arial](https://github.com/google/fonts) |  | OFL-1.1 |
| `office/fonts-calibri.bin` | [Carlito, stands in for Calibri](https://github.com/google/fonts) |  | OFL-1.1 |
| `office/fonts-times.bin` | [Tinos, stands in for Times New Roman](https://github.com/google/fonts) |  | OFL-1.1 |
| `office/fonts-courier.bin` | [Cousine, stands in for Courier New](https://github.com/google/fonts) |  | OFL-1.1 |
| `office/fonts-arabic.bin` | [Noto Naskh Arabic](https://github.com/google/fonts) |  | OFL-1.1 |
| `office/fonts-nastaliq.bin` | [Noto Nastaliq Urdu](https://github.com/google/fonts) |  | OFL-1.1 |
| `office/fonts-symbols.bin` | [Noto Sans Symbols 2](https://github.com/google/fonts) |  | OFL-1.1 |
| `office/sheetjs.js` | [SheetJS](https://sheetjs.com) | 0.20.3 | Apache-2.0 |
| `office/docx.js` | [docx](https://github.com/dolanmiu/docx) | docx 9.16.2, jszip 3.10.2 | MIT |
| `office/pptxgenjs.js` | [PptxGenJS](https://github.com/gitbrent/PptxGenJS) | pptxgenjs 4.0.1, jszip 3.10.2 | MIT |
| `office/tesseract.js` | [Tesseract loader](https://github.com/naptha/tesseract.js-core) | tesseract.js-core 7.0.0 | Apache-2.0 |
| `office/tesseract.wasm` | [Tesseract, with Leptonica](https://github.com/tesseract-ocr/tesseract) | tesseract.js-core 7.0.0 | Apache-2.0, BSD-2-Clause |
| `office/ocr-eng.bin` | [Text recognition for English](https://github.com/tesseract-ocr/tessdata_fast) | tessdata_fast 4.1.0 | Apache-2.0 |
| `office/ocr-ara.bin` | [Text recognition for Arabic](https://github.com/tesseract-ocr/tessdata_fast) | tessdata_fast 4.1.0 | Apache-2.0 |
| `office/ocr-urd.bin` | [Text recognition for Urdu](https://github.com/tesseract-ocr/tessdata_fast) | tessdata_fast 4.1.0 | Apache-2.0 |
| `office/licences.txt` | Licences of the document parts |  |  |
| `page/brotli-decode.js` | [Brotli decoder](https://github.com/google/brotli) | 1.2.0 | MIT |
| `page/icons.json` | [Lucide icons](https://github.com/lucide-icons/lucide) | 1.95.0 | ISC, MIT |
| `page/licences.txt` | Licences of the page itself |  |  |
| `page/nunito-900.woff2` | [Nunito, for headings](https://github.com/googlefonts/nunito) | fontsource 6.0.2 | OFL-1.1 |
| `page/barlow-semi-condensed-500.woff2` | [Barlow Semi Condensed, for the slip on the start page](https://github.com/jpt/barlow) | fontsource 6.0.2 | OFL-1.1 |
| `page/github.svg` | [GitHub mark, from Octicons](https://github.com/primer/octicons) | 19.44.0 | MIT |
