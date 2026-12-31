'use strict';
// Lists of pages, paper sizes, and small jobs for the engine.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

/** How to write a list of pages, for the help of an option. */
P.RANGE = 'For example 1-3, 5, 8-last. Also: odd, even.';

P.pagesOption = {
  id: 'pages',
  type: 'text',
  label: 'Pages',
  def: '',
  placeholder: 'All pages',
  help: P.RANGE,
};

/** The pages that a text names, as numbers from 0. */
P.pages = (text, n, what) => {
  const l = DC.parsePages(text, n, what);
  if (!l.length) throw new UserError(`No pages match "${text}".`);
  return l;
};

/** 1-based page list as short text: 1-3, 7 */
P.listText = l => {
  const a = [...new Set(l)].sort((x, y) => x - y);
  const r = [];
  for (let i = 0; i < a.length; i++) {
    let j = i;
    while (a[j + 1] === a[j] + 1) j++;
    r.push(i === j ? a[i] + 1 : `${a[i] + 1}-${a[j] + 1}`);
    i = j;
  }
  return r.join(', ');
};

/** 'Page 3' or 'Pages 3, 5-7'. */
P.pageText = (l, word = 'Page') => word + (new Set(l).size > 1 ? 's ' : ' ') + P.listText(l);

P.imagesToPdf = async (args, onProgress, o) =>
  (await P.engine('imagesToPdf', args, onProgress, o)).bytes;

P.box = ({ x, y, w, h }) => ({
  x: +x.toFixed(5),
  y: +y.toFixed(5),
  w: +w.toFixed(5),
  h: +h.toFixed(5),
});

/** A smaller PDF with just these pages (0-based). */
P.sub = async (bytes, pages, ctx = {}) =>
  (
    await P.engine(
      'build',
      { files: [{ bytes }], plan: pages.map(page => ({ src: 0, page })) },
      null,
      { signal: ctx.signal },
    )
  ).bytes;

P.info = (bytes, ctx = {}) => P.engine('info', { bytes }, null, { signal: ctx.signal });

P.PAPER = {
  a4: [595.28, 841.89],
  letter: [612, 792],
  legal: [612, 1008],
  a3: [841.89, 1190.55],
  a5: [419.53, 595.28],
};

P.MM = 72 / 25.4;
