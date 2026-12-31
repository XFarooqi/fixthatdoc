// Runs a tool in the page, but without its editor and form, and looks at what comes back.
import assert from 'node:assert/strict';

/**
 * Runs a tool without its page. at: places whose colours are wanted.
 * -> { error, notes, results: [{ name, note, size, width, height, colors }] }. An SVG or a PDF has its text instead of a
 * width, a height and colours.
 */
export const runTool = (page, id, files, options, at = []) =>
  page.evaluate(
    async ({ id, files, options, at }) => {
      const inputs = files.map(({ name, bytes }) => new File([Uint8Array.from(bytes)], name));
      const ctx = DC.makeCtx();
      let results;
      try {
        results = await DC.run(id, inputs, options, ctx);
      } catch (error) {
        const kind = error instanceof DC.UserError ? '' : 'not for the user: ';
        return { error: kind + error.message, notes: ctx.notes, results: [] };
      }
      const look = async ({ name, note, blob }) => {
        const about = { name, note, size: blob.size, text: '' };
        if (/svg|pdf/.test(blob.type)) return { ...about, text: await blob.text() };
        const bitmap = await createImageBitmap(blob);
        const { width, height } = bitmap;
        const colors = at.map(([x, y]) => {
          const pen = DC.el('canvas', { width: 1, height: 1 }).getContext('2d');
          pen.drawImage(bitmap, -x, -y);
          return [...pen.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        });
        return { ...about, width, height, colors };
      };
      const looked = [];
      for (const result of results) looked.push(await look(result));
      return { error: '', notes: ctx.notes, results: looked };
    },
    { id, files: files.map(({ name, buffer }) => ({ name, bytes: [...buffer] })), options, at },
  );

/** The only result of a run that has to work. */
export function only({ error, results, notes }) {
  assert.equal(error, '');
  assert.equal(results.length, 1);
  return { ...results[0], notes: notes.join(' | ') };
}
