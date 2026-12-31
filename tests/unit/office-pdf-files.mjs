// Small PDF files written by hand, and the reader that turns them into a document. Everything runs in Node with the pdf.js
// of the page, so no package has to be installed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import { readPdf } from '../../engine-office/src/read-pdf.js';
import { toText } from '../../engine-office/src/writers.js';

const vendored = name => fileURLToPath(new URL('../../vendor/pdf/' + name, import.meta.url));

function loadPdfjs() {
  const { warn } = console;
  console.warn = () => {}; // it reports that Node cannot draw, which no test here needs
  try {
    for (const name of ['pdfjs-worker.js', 'pdfjs.js'])
      runInThisContext(readFileSync(vendored(name), 'utf8'), { filename: vendored(name) });
  } finally {
    console.warn = warn;
  }
  return globalThis.pdfjsLib;
}

const pdfjs = loadPdfjs();

/** The fonts that every PDF program has. pdf.js asks for their files, but the places of the letters are known without them. */
class NoFiles {
  async fetch({ filename }) {
    throw new Error(filename + ' is not needed');
  }
}

const FONTS = { F1: 'Helvetica', F2: 'Helvetica-Bold' };
const fontObjects = Object.values(FONTS).map(
  name => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`,
);

export const stream = (content, entries = '') =>
  `<< ${entries} /Length ${content.length} >>\nstream\n${content}\nendstream`;

/** Numbers of the objects that a test adds itself, in `objects`. */
export const FIRST_OWN_OBJECT = 6;

/**
 * A PDF with one page. `content`: its drawing instructions, with Helvetica as F1 and its bold font as F2. `resources` and
 * `page` are further entries of these dictionaries, `objects` are further objects, the first one has number 6.
 */
export function pdfFile(content, { fonts = '', resources = '', page = '', objects = [] } = {}) {
  const pageEntries =
    `/MediaBox [0 0 595 842] /Contents 3 0 R ` +
    `/Resources << /Font << /F1 4 0 R /F2 5 0 R ${fonts} >> ${resources} >> ${page}`;
  const all = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count 1 /Kids [<< /Type /Page /Parent 2 0 R ${pageEntries} >>] >>`,
    stream(content),
    ...fontObjects,
    ...objects,
  ];
  let file = '%PDF-1.7\n';
  const starts = all.map((body, i) => {
    const start = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return start;
  });
  const entries = starts.map(start => String(start).padStart(10, '0') + ' 00000 n \n').join('');
  const table = file.length;
  file += `xref\n0 ${all.length + 1}\n0000000000 65535 f \n${entries}`;
  file += `trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`;
  return Uint8Array.from(file, letter => letter.charCodeAt(0));
}

/** The document that the reader makes of a PDF. */
export async function documentOf(data, options) {
  const task = pdfjs.getDocument({
    data,
    BinaryDataFactory: NoFiles,
    useWorkerFetch: false,
    standardFontDataUrl: 'fonts/',
    fontExtraProperties: true,
    verbosity: 0,
  });
  try {
    return await readPdf(pdfjs, await task.promise, { images: false, ...options });
  } finally {
    await task.destroy();
  }
}

/** The text of a PDF as { text, warnings }: its lines, with a tab between cells, and the codes of what is reported. */
export async function textOfPdf(data, options) {
  const model = await documentOf(data, options);
  return { text: toText(model).trimEnd(), warnings: model.warnings.map(({ c }) => c) };
}

/** Instructions that write a text. */
export const write = (text, x, y, { font = 'F1', size = 12, before = '' } = {}) =>
  `BT ${before} /${font} ${size} Tf ${x} ${y} Td (${text}) Tj ET\n`;
