'use strict';
// The preview of something that is stamped on a page.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

/** Page canvas with an overlay page drawn over (or under) it. When there is nothing to draw, the plain page with the reason. */
async function previewOver(doc, i, make, behind, alpha = 1) {
  const c = await P.canvas(doc, i, { maxSide: 1100 });
  const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
  const ov = await P.overlay();
  try {
    if ((await make(ov, v.width, v.height, i)) === false) return c;
  } catch (e) {
    if (!(e instanceof UserError)) {
      P.free(c);
      throw e;
    }
    c.say = e.message;
    return c;
  }
  if (ov.count && ov.hasText()) c.say = P.leftOut(await ov.text());
  const d = await P.view(await ov.bytes(), { own: true });
  try {
    const m = await P.canvas(d, 0, { maxSide: 1100, background: 'transparent' });
    const g = c.getContext('2d');
    if (behind) g.globalCompositeOperation = 'multiply';
    g.globalAlpha = alpha;
    g.drawImage(m, 0, 0, c.width, c.height);
    P.free(m);
    return c;
  } finally {
    P.close(d);
  }
}
P.previewOver = previewOver;
