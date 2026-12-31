'use strict';
// Text and pictures that are put on pages. They are drawn on an overlay, a PDF with one upright page for each page of the
// file, and the engine then stamps it on.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

P.overlay = async () => {
  const L = await P.lib();
  const doc = await L.PDFDocument.create({ updateMetadata: false });
  let T = null;
  const pics = new Map();
  return {
    L,
    doc,
    page: (w, h) => doc.addPage([w, h]),
    get count() {
      return doc.getPageCount();
    },
    async text() {
      if (T) return T;
      if (!DC.text || !DC.text.engine)
        throw new UserError(
          'Adding text needs the text module, which is missing from this copy of the app.',
        );
      return (T = await DC.text.engine(doc));
    },
    hasText: () => !!T,
    async image(key, { bytes, kind }) {
      if (!pics.has(key))
        pics.set(key, await (kind === 'png' ? doc.embedPng(bytes) : doc.embedJpg(bytes)));
      return pics.get(key);
    },
    async bytes(ctx) {
      if (T) {
        await T.finish();
        if (ctx && P.leftOut(T)) ctx.note(P.leftOut(T));
      }
      return doc.save({
        useObjectStreams: false,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
    },
  };
};

/** Which characters no font could draw, as a sentence, or ''. Measure or draw the text first. */
P.leftOut = T => {
  const l = P.lacking(T);
  return l ? `No built-in font has these characters, so they were left out: ${l}` : '';
};

const UNSEEN = /[\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** Nothing but spaces and invisible characters. Private characters count as text, so they are refused by name later. */
P.blank = s => !/\p{Co}/u.test((s = String(s ?? ''))) && !s.replace(UNSEEN, '');

/** Characters without a font, as a list to print. Invisible ones are not worth a word. Private characters are kept: they were meant to show something. */
P.lacking = T =>
  [...(T.missing || [])]
    .filter(c => /\p{Co}/u.test(c) || c.replace(UNSEEN, ''))
    .slice(0, 30)
    .join(' ');

/** Does anything of this text show on paper? Spaces, invisible characters and characters without a font do not count. */
P.shows = (T, text) => {
  T.measure(text, { size: 12 });
  let s = String(text);
  for (const m of T.missing || []) s = s.split(m).join('');
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(s.replace(UNSEEN, ''));
};

P.color = (L, hex) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  if (!m) throw new UserError(`"${hex}" is not a colour.`);
  return L.rgb(...m.slice(1).map(x => parseInt(x, 16) / 255));
};
