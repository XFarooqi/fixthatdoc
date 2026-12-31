// Urdu and Arabic lines with numbers, signs, brackets and Latin words: Chromium makes a PDF of them, and the text that the
// app reads from it must be what was typed. Needs Chromium, because only that can print to a PDF here.
//   node tests/office/rtl.mjs chromium <app.html>
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { suite } from '../lib/browser.mjs';

const URDU = [
  'قیمت ۱۲۵۰ روپے ہے',
  'تاریخ ۰۵/۰۶/۲۰۲۶ کو',
  'کل رقم 1,25,000 روپے',
  'رقم مبلغ 1,25,000/- روپے (ایک لاکھ پچیس ہزار)',
  'رعایت 15% ہے',
  'بقایا -5,000 روپے',
  'فون +966 50 123 4567 پر رابطہ کریں',
  'مورخہ 05/06/2026 کو جاری ہوا۔',
  'کمپنی ABC Traders (Pvt) Ltd. لاہور',
  'ماڈل Samsung A15 کی قیمت 45,000 ہے',
  'ای میل info@example.com پر بھیجیں',
  'دفعہ (1) اور (2) کے تحت',
  'وقت 10:30 بجے',
  '1. پہلی شق',
  '2) دوسری شق',
  'صفحہ 3 از 12',
  'رقم Rs. 5,000 ادا کی گئی',
];
const ARABIC = [
  'المبلغ ١٢٥٠ ريال',
  'التاريخ ٠٥/٠٦/٢٠٢٦ م',
  'الخصم ١٥٪ فقط',
  'رقم الهاتف 0501234567',
  'المجموع (12,500.75) ريال',
  'شركة XYZ Trading المحدودة',
];

/** A font out of one of the packs in vendor/office: length of the index, index as JSON, fonts. */
function fontOf(pack, name) {
  const bytes = readFileSync(new URL('../../vendor/office/' + pack, import.meta.url));
  const start = 4 + bytes.readUInt32LE(0);
  const [offset, length] = JSON.parse(bytes.toString('utf8', 4, start))[name];
  const data = bytes.subarray(start + offset, start + offset + length).toString('base64');
  return `url(data:font/ttf;base64,${data})`;
}

const FONTS = {
  Naskh: fontOf('fonts-arabic.bin', 'NotoNaskhArabic'),
  Nastaliq: fontOf('fonts-nastaliq.bin', 'NotoNastaliqUrdu'),
  Latin: fontOf('fonts-arial.bin', 'Arimo-VF'),
};

async function print(context, lines, font) {
  const faces = Object.entries(FONTS).map(
    ([name, source]) => `@font-face { font-family: ${name}; src: ${source} }`,
  );
  const page = await context.newPage();
  await page.setContent(
    `<!doctype html><html dir="rtl"><style>${faces.join('')} body { font: 15px ${font}, Latin }</style>` +
      `<body>${lines.map(line => `<p>${line}</p>`).join('')}</body></html>`,
  );
  await page.evaluate(() => document.fonts.ready);
  const pdf = await page.pdf({
    format: 'A4',
    margin: { top: '20mm', left: '20mm', right: '20mm' },
  });
  await page.close();
  return pdf;
}

/** Converts a PDF to text in the app and returns its lines without the invisible direction marks. */
async function readText(page, pdf) {
  const text = await page.evaluate(async data => {
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
    const [result] = await DC.run(
      'pdf-to-text',
      [new File([bytes], 'lines.pdf')],
      {},
      DC.makeCtx(),
    );
    return result.blob.text();
  }, pdf.toString('base64'));
  const lines = text.replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').split('\n');
  return lines.map(line => line.trim()).filter(Boolean);
}

await suite(check => {
  for (const [name, lines, font] of [
    ['Urdu in Naskh', URDU, 'Naskh'],
    ['Urdu in Nastaliq', URDU, 'Nastaliq'],
    ['Arabic', ARABIC, 'Naskh'],
  ]) {
    check(name, async ({ page, context }) => {
      assert.deepEqual(await readText(page, await print(context, lines, font)), lines);
    });
  }
});
