'use strict';
// What Edit PDF and Sign PDF put on a page: the items, and what is checked before they are drawn.
//
// ITEM FORMAT (o.items of edit-pdf and sign-pdf). Items are drawn in list order, later ones on top.
//   { page, type, x, y, w, h, ... }
//   page      0 = first page. Instead of page, pages: 'all' | '1-3, last' puts the item on several pages: the size in points
//             and the relative place stay the same, also when the pages differ in size (the numbers then refer to `page`, else to the first listed page).
//   x y w h   box as fractions 0..1 of the page AS DISPLAYED (after /Rotate and CropBox), origin at the top left
//   Lengths marked pt are PDF points. Colours are '#rrggbb'. opacity is 0..1, default 1.
//
//   text       text, size pt (12), color, bold, italic, align 'left' | 'center' | 'right' (default follows the script), line (line distance / size, 1.2).
//              Starts at the top of the box and wraps at its width; h is not used. fit: true instead scales the text to fill the box, without wrapping.
//   cover      fill (box colour, '#ffffff') and optionally the same text properties. The text sits in the middle of the height, 2 pt from the sides.
//              It wraps when the box is at least two lines high. The page content underneath stays in the file.
//   image      image: File, Blob, DC.Src, or { bytes, kind: 'jpeg' | 'png', width, height }. JPEG bytes are embedded unchanged. Fills the box.
//   rect, ellipse   color (outline, null = none), width pt (2; 0 = none), fill (null = none). The outline stays inside the box.
//   line, arrow     color, width pt (2), from: the corner of the box where it starts, 'tl' | 'tr' | 'bl' | 'br' ('tl'); it ends in the opposite corner. h or w may be 0.
//   pen        strokes: [[[x, y], ...], ...] as fractions of the box, color, width pt (2), or thick: line width as a share of the box width, so a signature scales as a whole
//   highlight  color ('#ffe94d'); darkens like ink, so the text below stays readable
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const TYPES = (E.TYPES = {
  text: 'Text',
  cover: 'Cover',
  image: 'Picture',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  arrow: 'Arrow',
  pen: 'Drawing',
  highlight: 'Highlight',
});

const THIN = new Set(['line', 'arrow', 'pen']);

E.PAD = 2;

E.num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

E.isText = it => it.type === 'text' || (it.type === 'cover' && !!String(it.text || '').trim());

/** The same item on a page of another size: same size in points, same relative middle, always inside the page. a, b: { w, h } in points. */
E.moveTo = (it, a, b) => {
  if (Math.abs(a.w - b.w) < 0.01 && Math.abs(a.h - b.h) < 0.01) return Object.assign({}, it);
  const w = it.w * a.w;
  const h = (it.h || 0) * a.h;
  const k = Math.min(1, b.w / (w || 1), b.h / (h || 1));
  const nw = (w * k) / b.w;
  const nh = (h * k) / b.h;
  const at = (m, s) => DC.clamp(m - s / 2, 0, 1 - s);
  return Object.assign(
    {},
    it,
    { x: at(it.x + it.w / 2, nw), y: at(it.y + (it.h || 0) / 2, nh), w: nw, h: nh },
    k < 1 && it.size ? { size: it.size * k } : null,
  );
};

/** Plain data in, clean items out, one per page. Anything that cannot be drawn is refused by name. info: page sizes from P.info. */
E.check = (items, info) => {
  const out = [];
  (Array.isArray(items) ? items : []).forEach((raw, i) => {
    const bad = m => {
      throw new UserError(`Item ${i + 1} ${m}`);
    };
    const it = Object.assign({}, raw);
    if (!TYPES[it.type]) bad(`has an unknown type: "${it.type}".`);
    if (it.type === 'text' && P.blank(it.text)) return; // an empty text box draws nothing
    for (const k of ['x', 'y', 'w'])
      if (!Number.isFinite((it[k] = E.num(it[k], NaN)))) bad(`has no usable value for ${k}.`);
    it.h = E.num(it.h, it.type === 'text' && !it.fit ? 0 : NaN);
    if (!Number.isFinite(it.h)) bad('has no usable value for h.');
    if (
      it.w < 0 ||
      it.h < 0 ||
      (!THIN.has(it.type) && (!it.w || (!it.h && (it.type !== 'text' || it.fit))))
    )
      bad('has no size.');
    if (it.x >= 1 || it.y >= 1 || it.x + it.w < 0 || it.y + it.h < 0) bad('lies outside the page.');
    if (it.type === 'image' && !it.image) bad('has no picture.');
    if (it.type === 'pen' && !(Array.isArray(it.strokes) && it.strokes.some(s => s && s.length)))
      bad('has no strokes.');
    it.opacity = DC.clamp(E.num(it.opacity, 1), 0, 1);
    it.width = Math.max(0, E.num(it.width, 2));
    if (E.isText(it)) {
      it.size = E.num(it.size, 12);
      if (!it.fit && !(it.size > 0 && it.size <= 2000)) bad('has no usable text size.');
      it.color = it.color || '#000000';
    }
    const list = it.pages != null ? P.pages(it.pages, info.length) : [E.num(it.page, 0)];
    const ref = it.page != null ? it.page : list[0];
    delete it.pages;
    for (const q of [ref, ...list])
      if (!Number.isInteger(q) || q < 0 || q >= info.length)
        bad(`is for page ${q + 1}, but the file has ${DC.plural(info.length, 'page')}.`);
    for (const q of new Set(list))
      out.push(
        Object.assign(q === ref ? Object.assign({}, it) : E.moveTo(it, info[ref], info[q]), {
          page: q,
        }),
      );
  });
  if (!out.length) throw new UserError('Add something to a page first.');
  return out;
};
