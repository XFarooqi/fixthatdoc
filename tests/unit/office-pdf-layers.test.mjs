// What stands on a switched off layer is not on the page, so it is not in the result either. The user is told.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIRST_OWN_OBJECT, pdfFile, textOfPdf, write } from './office-pdf-files.mjs';

const [OFF, ON, FORM] = [0, 1, 2].map(i => FIRST_OWN_OBJECT + i);
const LAYERS =
  `/OCProperties << /OCGs [${OFF} 0 R ${ON} 0 R] ` +
  `/D << /ON [${ON} 0 R] /OFF [${OFF} 0 R] >> >>`;

/** A page with one layer that is on and one that is off. The form /Fm1 stands on the second. */
function fileWithLayers(content) {
  const text = write('In a form 7.00', 72, 600);
  const form =
    `<< /Type /XObject /Subtype /Form /BBox [0 0 595 842] /OC ${OFF} 0 R ` +
    `/Resources << /Font << /F1 4 0 R >> >> /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const data = pdfFile(content, {
    resources: `/Properties << /Off ${OFF} 0 R /On ${ON} 0 R >> /XObject << /Fm1 ${FORM} 0 R >>`,
    objects: ['<< /Type /OCG /Name (Off) >>', '<< /Type /OCG /Name (On) >>', form],
  });
  const latin1 = new TextDecoder('latin1').decode(data);
  const changed = latin1.replace('/Type /Catalog', `/Type /Catalog ${LAYERS}`);
  return Uint8Array.from(changed, letter => letter.charCodeAt(0));
}
const onLayer = (name, content) => `/OC /${name} BDC\n${content}EMC\n`;

test('leaves out text on layers that are switched off, and says so', async () => {
  const data = fileWithLayers(
    write('Total 1,250.00', 72, 700) +
      onLayer('Off', write('Old price 9,999.00', 72, 680)) +
      onLayer('On', write('Tax 20.00', 72, 660)) +
      '/Fm1 Do\n',
  );
  assert.deepEqual(await textOfPdf(data), {
    text: 'Total 1,250.00\nTax 20.00',
    warnings: ['hidden'],
  });
});

test('keeps the place of text behind hidden text on the same line', async () => {
  const line =
    'BT /F1 12 Tf 72 700 Td (Total ) Tj ' +
    onLayer('Off', '(9,999.00 ) Tj ') +
    '(1,250.00) Tj ET\n';
  const { text } = await textOfPdf(fileWithLayers(line));
  assert.match(text, /^Total\s+1,250\.00$/);
});
