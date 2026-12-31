'use strict';
// The small picture beside a PDF in the list of files.
const DC = window.DC;
const { icon } = DC;
const P = (DC.pdf ||= {});

let line = Promise.resolve();

P.queue = fn => {
  const r = line.then(fn, fn);
  line = r.catch(() => {});
  return r;
};

const before = DC.thumb;

DC.thumb = async src => {
  if (src.kind !== 'pdf') return before ? before(src) : null;
  if (src.size > 150e6) return null;
  return P.queue(async () => {
    let doc;
    try {
      const b = await P.open(src);
      doc = await P.view(b, { own: true, repair: false });
      return await P.canvas(doc, 0, { maxSide: 120 });
    } catch {
      return src.locked !== false && src.password === undefined ? icon('lock') : null;
    } finally {
      P.close(doc);
    }
  });
};
