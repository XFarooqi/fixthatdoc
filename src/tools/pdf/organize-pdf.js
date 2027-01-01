'use strict';
// Organise pages: another order, turned, copied, removed and added pages.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

const MOST_UNDO = 60;
const THUMB = 300; // pixels of the longer side

/** A picture file on a canvas, as small as the page pictures. */
async function smallPicture(file) {
  const { bytes } = await P.picture(file);
  const bitmap = await createImageBitmap(new Blob([bytes]));
  const scale = THUMB / Math.max(bitmap.width, bitmap.height);
  const canvas = el('canvas', {
    width: Math.round(bitmap.width * scale),
    height: Math.round(bitmap.height * scale),
  });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** Takes one page from each list in turn. */
function interleaved(lists) {
  const longest = Math.max(...lists.map(({ length }) => length));
  return Array.from({ length: longest }, (_, i) =>
    lists.flatMap(list => list.slice(i, i + 1)),
  ).flat();
}

/**
 * The page with all pages of all files. An item is { file, page, turn } or { blank: true, turn }. The items and the steps
 * that can be undone are kept in the options, so that they are still there when files are added.
 */
class Organizer {
  constructor(host, files, api) {
    Object.assign(this, { host, files, api });
    this.kept = api.opts.$org ||= { items: [], known: new Set(), undo: [] };
    this.docs = P.openViews(api);
  }

  get items() {
    return this.kept.items;
  }

  set items(items) {
    this.kept.items = items;
    if (this.gridOptions) this.gridOptions.items = items;
  }

  /** Adds the pages of new files and drops those of files that were taken away. False when the page was left meanwhile. */
  async readFiles() {
    const { known } = this.kept;
    this.items = this.items.filter(({ blank, file }) => blank || this.files.includes(file));
    for (const file of this.files) {
      if (known.has(file.id)) continue;
      const count = file.kind === 'pdf' ? (await this.docs.get(file)).numPages : 1;
      if (!this.api.alive()) return false;
      known.add(file.id);
      for (let page = 0; page < count; page++) this.items.push({ file, page, turn: 0 });
    }
    for (const id of [...known]) if (!this.files.some(file => file.id === id)) known.delete(id);
    return true;
  }

  show() {
    this.undoButton = P.btn('Undo', 'undo-2', () => this.undo());
    this.mixButton = P.btn('Interleave files', 'arrow-left-right', () => this.interleave());
    this.hint = el('p', { class: 'pdf-hint', 'aria-live': 'polite' });
    const button = (label, icon, change) => P.btn(label, icon, () => this.change(change));
    this.host.append(
      el(
        'div',
        { class: 'pdf-bar' },
        this.undoButton,
        button('Turn all', 'rotate-cw', () => this.items.forEach(item => this.turn(item, 90))),
        button('Reverse order', 'flip-vertical-2', () => (this.items = [...this.items].reverse())),
        button('Add blank page', 'file-plus', () => this.items.push({ blank: true, turn: 0 })),
        this.mixButton,
      ),
      this.hint,
    );
    this.gridOptions = {
      items: this.items,
      key: item => String(item.turn),
      paint: item => this.paint(item),
      caption: (item, i) => [String(i + 1), this.origin(item, i)],
      name: (item, i) =>
        `Position ${i + 1}, ${
          item.blank ? 'blank page' : `page ${item.page + 1} of ${item.file.name}`
        }. Alt with arrow keys moves it, R turns it, Delete removes it.`,
      tools: (item, i) => this.tools(item, i),
      onmove: (from, to) => this.change(() => this.move(from, to)),
      onkey: (event, item, i) => this.onKey(event, item, i),
    };
    this.grid = P.grid(this.host, this.gridOptions);
    this.showState();
  }

  showState() {
    this.undoButton.disabled = !this.kept.undo.length;
    this.mixButton.hidden = this.filesInUse().length < 2;
    this.hint.textContent = `The new file has ${DC.plural(this.items.length, 'page')}.`;
  }

  /* ---------- how a page looks ---------- */

  async paint({ blank, file, page, turn }) {
    if (blank) return el('div', { class: 'blank' });
    const canvas =
      file.kind === 'pdf'
        ? await P.canvas(await this.docs.get(file), page, { maxSide: THUMB })
        : await smallPicture(file);
    return P.turned(canvas, turn);
  }

  /** Where a page comes from, unless it is where it was. */
  origin({ blank, file, page }, i) {
    if (blank) return 'Blank page';
    if (this.files.length < 2) return page === i ? '' : `was page ${page + 1}`;
    return file.stem + (file.kind === 'pdf' ? `, p. ${page + 1}` : '');
  }

  tools(item, i) {
    const button = (label, icon, change, attributes) =>
      P.ghost(label, icon, () => this.change(change), attributes);
    return [
      this.grip(i),
      button('Turn right', 'rotate-cw', () => this.turn(item, 90), { disabled: !!item.blank }),
      button('Duplicate', 'copy', () => this.duplicate(i)),
      button('Delete', 'trash-2', () => this.items.splice(i, 1)),
    ];
  }

  /** Something to drag a page by. Without a mouse it moves the page one place to the left. */
  grip(i) {
    return el(
      'button',
      {
        type: 'button',
        class: 'ghost grip',
        title: 'Drag to move',
        'aria-label': 'Move left',
        disabled: i === 0 && this.items.length < 2,
        onclick: event => {
          event.stopPropagation();
          if (i) this.change(() => this.move(i, i - 1));
        },
      },
      DC.icon('grip-vertical'),
    );
  }

  /* ---------- what can be done with the pages ---------- */

  /** Does something that can be undone. */
  change(action) {
    const { undo } = this.kept;
    undo.push(this.items.map(item => [item, item.turn]));
    if (undo.length > MOST_UNDO) undo.shift();
    action();
    this.update();
  }

  undo() {
    const before = this.kept.undo.pop();
    if (!before) return;
    this.items = before.map(([item, turn]) => Object.assign(item, { turn }));
    this.update();
  }

  update() {
    this.grid.draw();
    this.showState();
    this.api.changed();
  }

  turn(item, degrees) {
    if (!item.blank) item.turn = (item.turn + degrees + 360) % 360;
  }

  move(from, to) {
    this.items.splice(to, 0, ...this.items.splice(from, 1));
  }

  duplicate(i) {
    this.items.splice(i + 1, 0, { ...this.items[i] });
  }

  /** Returns true when the key was used. */
  onKey(event, item, i) {
    const key = event.key.toLowerCase();
    if (key === 'z' && (event.ctrlKey || event.metaKey)) this.undo();
    else if (key === 'r') this.change(() => this.turn(item, event.shiftKey ? -90 : 90));
    else if (key === 'd') this.change(() => this.duplicate(i));
    else if (key === 'delete' || key === 'backspace') {
      this.change(() => this.items.splice(i, 1));
      this.grid.focus(i);
    } else return false;
    return true;
  }

  filesInUse() {
    return [...new Set(this.items.filter(({ blank }) => !blank).map(({ file }) => file))];
  }

  async interleave() {
    const files = this.filesInUse();
    const answer = await DC.dialog(
      `Interleave ${files.length} files`,
      el(
        'p',
        {},
        'Takes one page from each file in turn. Use the second choice when the back sides were scanned last page first.',
      ),
      [
        ['In order', 'forward'],
        ['Last file reversed', 'backward'],
        ['Cancel', '', true],
      ],
    );
    if (!answer) return;
    this.change(() => {
      const lists = files.map(file => this.items.filter(item => item.file === file));
      if (answer === 'backward') lists.at(-1).reverse();
      this.items = [...interleaved(lists), ...this.items.filter(({ blank }) => blank)];
    });
  }

  /** The option `pages` for the run. */
  pages() {
    return this.items.map(({ blank, file, page, turn }) =>
      blank ? { blank: true } : { file: this.files.indexOf(file), page, rotate: turn },
    );
  }

  destroy() {
    this.grid?.destroy();
    this.docs.close();
  }
}

/** All files as PDF: [{ bytes, name, pages }]. Pictures get the paper of the first PDF. */
async function readAll(files, ctx) {
  const sources = [];
  let paper;
  for (const [i, file] of files.entries()) {
    ctx.progress((i / files.length) * 0.6, `Reading ${file.name}`);
    const bytes = await P.asPdf(file, ctx, paper);
    const { pages } = await P.info(bytes, ctx);
    if (!paper && file.kind === 'pdf') paper = [pages[0].w, pages[0].h];
    sources.push({ bytes, name: file.stem, pages });
    await ctx.tick();
  }
  return sources;
}

/** The pages for the engine. An empty page is as large as the page before it, or as the first real one. */
function planOf(pages, sources) {
  const sizeOf = ({ file, page, rotate = 0 }) => {
    const size = sources[file]?.pages[page];
    if (!size) throw new UserError(`Page ${(page || 0) + 1} does not exist.`);
    return rotate % 180 ? [size.h, size.w] : [size.w, size.h];
  };
  const first = pages.find(({ blank }) => !blank);
  let size = first ? sizeOf(first) : P.PAPER.a4;
  return pages.map(entry => {
    if (entry.blank) return { blank: Array.isArray(entry.blank) ? entry.blank : size };
    size = sizeOf(entry);
    return { src: entry.file, page: entry.page, rotate: entry.rotate || 0 };
  });
}

P.tool({
  id: 'organize-pdf',
  name: 'Organise pages',
  icon: 'layout-grid',
  desc: 'Reorder, turn, copy, delete and add pages',
  keywords: 'organize reorder sort arrange move duplicate blank reverse interleave scan insert',
  tip: 'Drag pages into order. Add more files to mix their pages in.',
  accept: ['pdf', 'image'],
  action: 'Create PDF',
  async view(host, files, api) {
    const organizer = new Organizer(host, files, api);
    if (await organizer.readFiles()) organizer.show();
    return { data: () => ({ pages: organizer.pages() }), destroy: () => organizer.destroy() };
  },
  /** pages: [{ file, page, rotate } | { blank: true | [w, h] }] in the wanted order; without it, all pages of all files. */
  async run(files, { pages }, ctx) {
    const sources = await readAll(files, ctx);
    const wanted =
      pages || sources.flatMap((source, file) => source.pages.map((_, page) => ({ file, page })));
    if (!wanted.length) throw new UserError('There are no pages left to save.');
    const plan = planOf(wanted, sources);
    const count = DC.plural(plan.length, 'page');
    ctx.progress(0.7, `Building ${count}`);
    const { bytes, report } = await P.engine(
      'build',
      { files: sources.map(({ bytes: file, name }) => ({ bytes: file, name })), plan },
      null,
      P.job(
        ctx,
        sources.map(source => source.bytes),
      ),
    );
    P.report(ctx, report);
    return [P.out(`${files[0].stem}-organised`, bytes, count)];
  },
});
