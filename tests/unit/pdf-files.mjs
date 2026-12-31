// Small PDF files written by hand, so that every test shows what is in its file.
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
