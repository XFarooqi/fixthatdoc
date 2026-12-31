// Answers to choices in a form, given to the engine without the page, which checks them first.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ops } from './pdf-engine.mjs';

const { PDFDocument } = globalThis.PDFEngine.lib;

/** A form with one group of buttons: "yes" and "no". */
async function formFile() {
  const document = await PDFDocument.create();
  const page = document.addPage([300, 200]);
  const group = document.getForm().createRadioGroup('answer');
  group.addOptionToPage('yes', page, { x: 20, y: 100, width: 15, height: 15 });
  group.addOptionToPage('no', page, { x: 60, y: 100, width: 15, height: 15 });
  return document.save();
}

const fill = async answer => {
  const steps = [{ op: 'fill', values: { answer } }];
  const { bytes } = await ops.edit({ bytes: await formFile(), steps });
  const filled = await PDFDocument.load(bytes);
  return filled.getForm().getRadioGroup('answer').getSelected();
};

test('a button of the group is chosen', async () => {
  assert.equal(await fill('no'), 'no');
});

test('an answer that no button has is refused, not dropped', async () => {
  await assert.rejects(fill('maybe'), {
    name: 'FieldError',
    message: '"maybe" is not one of the choices of "answer"',
  });
});
