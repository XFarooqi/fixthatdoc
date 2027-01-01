'use strict';
// Compare PDFs: which words and areas differ between two versions, as a list and as a PDF with both versions side by side.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

const OLD = 0;
const NEW = 1;

/* ---------- what is different ---------- */

/** The words of all pages of both files: [old, new], each a list of pages. */
async function wordsOf(docs, ctx) {
  const words = [[], []];
  for (const side of [OLD, NEW]) {
    const { numPages } = docs[side];
    for (let page = 0; page < numPages; page++) {
      words[side].push(await P.words(docs[side], page));
      ctx.progress((side + (page + 1) / numPages) * 0.15, 'Reading words');
      if (page % 10 === 9) await ctx.tick();
    }
  }
  return words;
}

/** Scans have no words. That is a mistake when only words are compared, and worth a note otherwise. */
function checkWords(words, files, what, ctx) {
  const empty = words.map(pages => pages.every(page => !page.length));
  if (what === 'look' || !empty.includes(true)) return;
  if (what === 'text') {
    const { name } = files[empty.indexOf(true)];
    throw new UserError(`"${name}" has no readable text, it is probably a scan. Choose "Look".`);
  }
  ctx.note(
    'At least one file has no readable text, so the pages were compared by how they look.',
    'fact',
  );
}

/** { gone, added, changes }: the words with their places, and the changes as [{ minus, plus }], each a list of words. */
function changedWords(before, after) {
  const gone = [];
  const added = [];
  const changes = [];
  let change = null;
  const textOf = words => words.map(({ w }) => w);
  for (const { t: kind, a, b } of P.compareWords(textOf(before), textOf(after))) {
    if (kind === ' ') {
      change = null;
      continue;
    }
    if (!change) changes.push((change = { minus: [], plus: [] }));
    if (kind === '-') {
      gone.push(before[a]);
      change.minus.push(before[a].w);
    } else {
      added.push(after[b]);
      change.plus.push(after[b].w);
    }
  }
  return { gone, added, changes };
}

/**
 * Compares the pages that belong together. Returns [{ pages: [old, new], gone, added, changes, areas }]. A page that only
 * one version has is -1 on the other side.
 */
async function comparePages(docs, words, what, ctx) {
  const pairs = P.matchPages(words[OLD], words[NEW]);
  const rows = [];
  for (const [k, pages] of pairs.entries()) {
    ctx.progress(0.3 + (0.5 * k) / pairs.length, `Comparing page ${k + 1} of ${pairs.length}`);
    const row = { pages, gone: [], added: [], changes: [], areas: [] };
    if (!pages.includes(-1)) {
      const [before, after] = pages;
      if (what !== 'look') Object.assign(row, changedWords(words[OLD][before], words[NEW][after]));
      if (what === 'look' || (what === 'both' && !row.changes.length))
        row.areas = await P.compareLooks(docs[OLD], before, docs[NEW], after, ctx.signal);
    }
    rows.push(row);
    await ctx.tick();
  }
  return rows;
}

const isChanged = ({ pages, changes, areas }) =>
  pages.includes(-1) || changes.length > 0 || areas.length > 0;

const total = (rows, key) => rows.reduce((sum, row) => sum + row[key].length, 0);

/* ---------- the list of changes ---------- */

function titleOf({ pages: [before, after] }) {
  if (before < 0) return `New page ${after + 1} (not in the old version)`;
  if (after < 0) return `Old page ${before + 1} (not in the new version)`;
  return `Old page ${before + 1}, new page ${after + 1}`;
}

function changeLine({ minus, plus }) {
  if (!plus.length) return `  removed: ${minus.join(' ')}`;
  if (!minus.length) return `  added: ${plus.join(' ')}`;
  return `  changed: ${minus.join(' ')}  ->  ${plus.join(' ')}`;
}

function summaryOf(rows, changed) {
  if (!changed.length) return 'No differences found.';
  const areas = total(rows, 'areas');
  return (
    `${DC.plural(changed.length, 'page')} with changes. Words removed: ${total(rows, 'gone')}. ` +
    `Words added: ${total(rows, 'added')}.${areas ? ` Areas that look different: ${areas}.` : ''}`
  );
}

function listOfChanges(files, rows, changed) {
  const lines = [
    `Old version: ${files[OLD].name}`,
    `New version: ${files[NEW].name}`,
    summaryOf(rows, changed),
    '',
  ];
  for (const row of changed) {
    const count = row.areas.length;
    lines.push(titleOf(row), ...row.changes.map(changeLine));
    if (count)
      lines.push(`  ${DC.plural(count, 'area')} ${count === 1 ? 'looks' : 'look'} different`);
    lines.push('');
  }
  return lines.join('\n');
}

/* ---------- both versions side by side ---------- */

const SHEET = { op: 'sheets', per: 2, orient: 'landscape', margin: 28, gap: 14, border: true };
const LABEL = { size: 9, color: '#444444' };
const LABEL_FROM_TOP = 19;

const MARKS = {
  gone: { color: [0.85, 0.1, 0.1], opacity: 0.28, borderWidth: 0 },
  added: { color: [0.05, 0.6, 0.2], opacity: 0.28, borderWidth: 0 },
  areas: { color: [0.95, 0.6, 0], opacity: 0.12, borderWidth: 1.2 },
};

async function sizeOf(doc, page) {
  const { width, height } = (await doc.getPage(page + 1)).getViewport({ scale: 1 });
  return [width, height];
}

/** Draws the marks of one kind on a page of the overlay. A mark is a little larger than its word. */
function drawMarks(overlay, page, [width, height], boxes, { color, ...look }) {
  const paint = overlay.L.rgb(...color);
  for (const box of boxes)
    page.drawRectangle({
      x: box.x * width - 1,
      y: (1 - box.y - box.height) * height - 1,
      width: box.width * width + 2,
      height: box.height * height + 2,
      color: paint,
      borderColor: paint,
      borderOpacity: 0.9,
      ...look,
    });
}

/** The pages of both versions in turn, with their marks. Where one has no such page, an empty one takes its place. */
async function markedPages(files, docs, rows, ctx) {
  const overlay = await P.overlay();
  const plan = [];
  const items = [];
  for (const row of rows)
    for (const side of [OLD, NEW]) {
      const page = row.pages[side];
      if (page < 0) {
        plan.push({ blank: await sizeOf(docs[1 - side], row.pages[1 - side]) });
        continue;
      }
      plan.push({ src: side, page });
      const kinds = [side === OLD ? 'gone' : 'added', 'areas'].filter(kind => row[kind].length);
      if (!kinds.length) continue;
      const size = await sizeOf(docs[side], page);
      const drawing = overlay.page(...size);
      for (const kind of kinds) drawMarks(overlay, drawing, size, row[kind], MARKS[kind]);
      items.push({ page: plan.length - 1, from: overlay.count - 1 });
    }
  const { bytes } = await P.engine(
    'build',
    { files: files.map(file => ({ bytes: file })), plan },
    null,
    {
      signal: ctx.signal,
    },
  );
  return {
    bytes,
    steps: items.length ? [{ op: 'stamp', overlay: await overlay.bytes(ctx), items }] : [],
  };
}

/** What stands above a sheet: [[text, x]]. On a tall sheet the versions are one above the other. */
function labelsOf([before, after], { cols, size: [width] }) {
  const of = page => (page < 0 ? 'no such page' : `page ${page + 1}`);
  if (cols !== 2)
    return [[`Above: old version, ${of(before)}. Below: new version, ${of(after)}`, SHEET.margin]];
  const say = (version, page) => `${version} version${page < 0 ? ':' : ','} ${of(page)}`;
  return [
    [say('Old', before), SHEET.margin],
    [say('New', after), width / 2 + SHEET.gap / 2],
  ];
}

async function labels(rows, sheet, ctx) {
  const overlay = await P.overlay();
  const text = await overlay.text();
  const items = rows.map(({ pages }, i) => {
    const page = overlay.page(...sheet.size);
    for (const [label, x] of labelsOf(pages, sheet))
      text.draw(page, label, { x, y: sheet.size[1] - LABEL_FROM_TOP, ...LABEL });
    return { page: i, from: i };
  });
  return { op: 'stamp', overlay: await overlay.bytes(ctx), items };
}

/** The PDF with the old version on the left and the new one on the right. */
async function sideBySide(files, docs, rows, ctx) {
  const edit = (bytes, steps) => P.engine('edit', { bytes, steps }, null, P.job(ctx, [bytes]));
  const marked = await markedPages(files, docs, rows, ctx);
  const sheets = await edit(marked.bytes, [...marked.steps, { ...SHEET, paper: P.PAPER.a4 }]);
  const { bytes } = await edit(sheets.bytes, [
    await labels(rows, sheets.out.at(-1), ctx),
    { op: 'meta', clear: true },
  ]);
  return bytes;
}

/** What the user should know about the result. */
function explain(rows, what, ctx) {
  const wordsOnly = rows.filter(
    ({ pages, changes, areas }) => !pages.includes(-1) && changes.length && !areas.length,
  );
  if (what === 'both' && wordsOnly.length) {
    const pages = P.pageText(
      wordsOnly.map(({ pages: [, after] }) => after),
      'New page',
    );
    ctx.note(
      `${pages} ${wordsOnly.length === 1 ? 'has' : 'have'} changed words, so pictures and layout were not compared there. Choose "Look" to see those changes too.`,
    );
  }
  const frames = total(rows, 'areas') ? ', orange frames areas that look different' : '';
  ctx.note(`Red marks words that are gone, green marks new words${frames}.`, 'fact');
}

P.tool({
  id: 'compare-pdf',
  name: 'Compare PDFs',
  icon: 'git-compare',
  desc: 'See what changed between two versions',
  keywords: 'diff difference versions changes track',
  accept: ['pdf'],
  min: 2,
  max: 2,
  order: true,
  roles: ['Old version', 'New version'],
  action: 'Compare',
  options: [
    {
      id: 'what',
      type: 'seg',
      label: 'Compare',
      def: 'both',
      choices: [
        ['both', 'Text and look'],
        ['text', 'Text'],
        ['look', 'Look'],
      ],
      help: 'Look compares pictures of the pages, which also works for scans.',
    },
    { id: 'only', type: 'check', label: 'Show only pages with changes', def: true },
  ],
  async run(files, { what, only }, ctx) {
    const bytes = [await P.open(files[OLD], ctx), await P.open(files[NEW], ctx)];
    const docs = [await P.view(bytes[OLD]), await P.view(bytes[NEW])];
    try {
      const words = await wordsOf(docs, ctx);
      checkWords(words, files, what, ctx);
      const rows = await comparePages(docs, words, what, ctx);
      const changed = rows.filter(isChanged);
      const name = `${files[OLD].stem}-compared`;
      const list = {
        name: `${name}.txt`,
        blob: DC.blob(listOfChanges(files, rows, changed), 'txt'),
        note: changed.length ? 'List of changes' : 'No differences found',
      };
      if (!changed.length) {
        ctx.note(
          what === 'text'
            ? 'The words are the same in both files. Pictures and layout were not compared.'
            : 'No differences were found.',
          'fact',
        );
        return [list];
      }
      ctx.progress(0.85, 'Drawing the result');
      const result = await sideBySide(bytes, docs, only ? changed : rows, ctx);
      explain(rows, what, ctx);
      return [P.out(name, result, `${DC.plural(changed.length, 'page')} with changes`), list];
    } finally {
      docs.forEach(P.close);
    }
  },
});
