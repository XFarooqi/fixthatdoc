// Pictures whose colours tell where each pixel came from, and a look into the pictures a tool made.
import { readFileSync } from 'node:fs';
import { file, png } from './samples.mjs';

/** Red is the column, green the row, and blue tells the pictures apart. Up to 256 x 256 pixels. */
export const mapped = (name, blue, width = 200, height = 150) =>
  file(
    name,
    png(width, height, (x, y) => [x, y, blue]),
  );

// Longer than a click may take, so that a click that does not get through is reported as one.
const LONGEST_DOWNLOAD = 30000; // milliseconds

/** The files that are offered now, as buffers: [{ name, buffer }] */
export async function savedFiles(page) {
  await page.locator('.res li').first().waitFor();
  const files = [];
  for (const button of await page.locator('.res li button').all()) {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: LONGEST_DOWNLOAD }),
      button.click(),
    ]);
    files.push({ name: download.suggestedFilename(), buffer: readFileSync(await download.path()) });
  }
  return files;
}

/** The colours at some places of a picture: { width, height, colors: [[red, green, blue], …] } */
export const lookAt = (page, buffer, places) =>
  page.evaluate(
    async ({ bytes, at }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)]));
      const { width, height } = bitmap;
      const pen = DC.el('canvas', { width, height }).getContext('2d');
      pen.drawImage(bitmap, 0, 0);
      const colors = at.map(([x, y]) => [...pen.getImageData(x, y, 1, 1).data.slice(0, 3)]);
      return { width, height, colors };
    },
    { bytes: [...buffer], at: places },
  );

/** Saves every result and looks at the same places of each: [{ name, width, height, colors }] */
export async function savedPictures(page, places = [[0, 0]]) {
  const found = [];
  for (const { name, buffer } of await savedFiles(page))
    found.push({ name, ...(await lookAt(page, buffer, places)) });
  return found;
}
