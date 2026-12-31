// Small files made on the spot, so that these tests need no sample folder.
import zlib from 'node:zlib';

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, crc]);
};

/** A PNG picture. color(x, y) returns [red, green, blue]. */
export function png(width, height, color = (x, y) => [x % 256, y % 256, 128]) {
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(color(x, y), y * (1 + width * 3) + 1 + x * 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A PDF file made of these objects. The first one is the catalog. */
function pdfOf(objects) {
  let text = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = text.length;
    text += i + 1 + ' 0 obj\n' + object + '\nendobj\n';
    return offset;
  });
  const start = text.length;
  text += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  text += offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  text += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n';
  return Buffer.from(text + start + '\n%%EOF\n', 'latin1');
}

const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
const writing = (text, size, x, y) => {
  const content =
    'BT /F1 ' + size + ' Tf ' + x + ' ' + y + ' Td (' + text.replace(/[()\\]/g, '\\$&') + ') Tj ET';
  return '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream';
};

/** A PDF file with one line of black text on each page. */
export const pdf = (...lines) => pdfWith({ size: 24 }, ...lines);

export function pdfWith({ size }, ...lines) {
  const pages = lines.map((_, i) => 4 + i * 2 + ' 0 R').join(' ');
  const page =
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >>';
  return pdfOf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + lines.length + ' /Kids [' + pages + '] >>',
    HELVETICA,
    ...lines.flatMap((line, i) => [
      '<< ' + page + ' /Contents ' + (5 + i * 2) + ' 0 R >>',
      writing(line, size, 60, 760),
    ]),
  ]);
}

/** A PDF form with one empty text field. */
export const formPdf = label =>
  pdfOf([
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 3 0 R >> >> >> >>',
    '<< /Type /Pages /Count 1 /Kids [4 0 R] >>',
    HELVETICA,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R /Annots [6 0 R] >>',
    writing(label, 12, 60, 745),
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /TU (' +
      label +
      ') /Rect [200 736 480 760] /P 4 0 R /F 4 /DA (/F1 12 Tf 0 g) >>',
  ]);

export const file = (name, buffer, mimeType = '') => ({ name, buffer, mimeType });
