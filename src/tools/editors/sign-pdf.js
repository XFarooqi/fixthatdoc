'use strict';
// Sign PDF. items: see lib/items.js. A signature is one of
//   drawn     { type: 'pen', strokes, thick, color }          vector strokes that scale as a whole
//   typed     { type: 'text', fit: true, text, italic, color } scaled to fill the box; dates and initials work the same way
//   picture   { type: 'image', image }
// pages: 'all' or '1-3' puts one item on several pages.
const DC = window.DC;
const { el, icon, UserError } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

/** What can be put on a page. size: the largest width and height in points. */
E.MARKS = {
  sign: { name: 'Signature', icon: 'signature', size: [170, 60] },
  initials: { name: 'Initials', icon: 'pencil', size: [70, 30] },
  date: { name: 'Date', size: [200, 14] },
};
const FROM_RIGHT = 50; // points
const LOWEST = 0.86; // of the page, where the first mark ends
const GAP = 6; // points between marks

const isTouching = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

class Signer {
  constructor(host, api, doc) {
    Object.assign(this, { api, doc });
    this.running = P.pending();
    this.lastGroup = 0;
    this.place = el('div');
    this.columns = el('div', { class: 'pe-cols' }, this.place);
    this.cards = Object.keys(E.MARKS).map(kind => this.card(kind));
    const marks = el(
      'div',
      { class: 'ps-marks' },
      this.cards.map(({ node }) => node),
    );
    host.append(el('div', { class: 'pe' }, marks, this.columns));
  }

  async start(sizes) {
    this.board = await E.board(this.place, this.doc, sizes, this.api, {
      describe: ({ kind, type, text }) => E.MARKS[kind].name + (type === 'text' ? `: ${text}` : ''),
      onselect: () => this.panel.show(),
    });
    this.panel = new E.MarkPanel(this);
    this.columns.append(this.panel.node);
    this.panel.show(true);
    this.showCards();
  }

  /** Only measures text. */
  async ruler() {
    this.text ??= await (await P.overlay()).text();
    return this.text;
  }

  /* ---------- the cards above the page ---------- */

  card(kind) {
    const { name } = E.MARKS[kind];
    const look = el('span', { class: 'ps-look' });
    const put = again => this.running.add(this.put(kind, again));
    // The space is not seen, but it keeps the two apart for everything that reads the text.
    const main = el(
      'button',
      { type: 'button', onclick: () => put() },
      look,
      ' ',
      el('span', {}, name),
    );
    const change =
      kind === 'date' ? null : P.ghost(`Change ${name.toLowerCase()}`, 'pencil', () => put(true));
    return { kind, look, main, change, node: el('div', { class: 'ps-card' }, main, change) };
  }

  showCards() {
    for (const card of this.cards) this.showCard(card);
  }

  async showCard({ kind, look, main, change }) {
    const isReady = kind === 'date' || !!E.keptSignatures[kind];
    if (change) change.hidden = !isReady;
    look.replaceChildren(await this.lookOf(kind));
    // The visible words come first, so that people who control the page by voice can say them.
    const visible = [look.textContent, E.MARKS[kind].name].filter(Boolean).join(' ');
    main.setAttribute('aria-label', `${visible}: ${isReady ? 'put it on this page' : 'create it'}`);
  }

  async lookOf(kind) {
    if (kind === 'date') return E.dateFormats(new Date())[E.dateStyle];
    const kept = E.keptSignatures[kind];
    if (!kept) return icon(E.MARKS[kind].icon);
    const { how, item, aspect } = kept;
    if (how === 'draw') return E.inkPreview(item, aspect);
    if (how === 'picture') return E.picturePreview(item.image);
    return E.textPreview(item, 48).catch(() => item.text);
  }

  /* ---------- marks on the page ---------- */

  /** Puts a mark on the page, and asks for it first when needed or when it should be another one (again). */
  async put(kind, again = false) {
    try {
      const before = E.keptSignatures[kind];
      const mark = kind === 'date' ? await this.today() : await this.signature(kind, again);
      if (!mark) return;
      const { selected } = this.board;
      if (again && before && selected?.kind === kind) this.replace(selected, mark);
      else {
        await this.board.turned();
        this.add(kind, mark);
      }
    } catch (error) {
      const problem = P.reason(error, 'This could not be added');
      this.api.say(problem);
      return problem;
    }
  }

  async today() {
    const text = E.dateFormats(new Date())[E.dateStyle];
    const item = { type: 'text', fit: true, text, color: '#000000' };
    return { item, aspect: E.textAspect(await this.ruler(), item) };
  }

  async signature(kind, again) {
    if (!again && E.keptSignatures[kind]) return E.keptSignatures[kind];
    const made = await E.makeSignature(kind);
    if (made) this.showCards();
    return made;
  }

  /** At the bottom right, above the marks that are there already. */
  add(kind, { item, aspect }) {
    const { board } = this;
    const page = board.sizeNow;
    const [widest, highest] = E.MARKS[kind].size;
    const height = Math.min(highest, widest / aspect, page.h * 0.3);
    const width = Math.min(height * aspect, page.w * 0.8);
    const w = width / page.w;
    const h = width / aspect / page.h;
    const box = { x: Math.max(0, 1 - w - FROM_RIGHT / page.w), y: LOWEST - h, w, h };
    for (let tries = 0; tries < 12; tries++) {
      if (!board.stage.items.some(other => isTouching(other, box))) break;
      box.y -= h + GAP / page.h;
    }
    box.y = DC.clamp(box.y, 0, 1 - h);
    const added = board.add({ ...item, ...box, aspect, kind }, { focus: true });
    board.stage.nodeOf(added).scrollIntoView({ block: 'nearest' });
  }

  /** Another signature in the same place, at the same width. */
  replace(old, { item, aspect }) {
    const page = this.board.sizeNow;
    const { x, w, kind } = old;
    const h = (w * page.w) / aspect / page.h;
    const y = DC.clamp(old.y + old.h / 2 - h / 2, 0, Math.max(0, 1 - h));
    this.board.remove(old);
    this.board.add({ ...item, x, y, w, h, kind, aspect }, { focus: true });
  }

  /* ---------- the same mark on several pages ---------- */

  /** The pages that have a copy of a mark. Copies belong to one group. */
  pagesOf({ group }) {
    if (!group) return [this.board.page];
    return [...this.board.itemsByPage.entries()]
      .filter(([, items]) => items.some(item => item.group === group))
      .map(([page]) => page);
  }

  /** Puts copies of a mark on these pages, in place of the copies that were there. */
  spread(item, pages) {
    const { board } = this;
    const from = board.page;
    item.group ||= ++this.lastGroup;
    board.itemsByPage.forEach((items, page) => {
      if (page === from) return;
      items.splice(0, items.length, ...items.filter(({ group }) => group !== item.group));
    });
    for (const page of new Set(pages))
      if (page !== from)
        board.add(E.moveTo(item, board.sizes[from], board.sizes[page]), { at: page });
    board.save();
    this.panel.show(true);
    DC.toast(`Now on ${P.pageText(this.pagesOf(item), 'page')}.`);
  }

  /** The option `items` for the run. */
  async items() {
    await this.running.all();
    this.panel.spreadToTypedPages();
    await this.board.settled();
    return this.board.items().map(({ kind, ...item }) => item);
  }
}

P.tool({
  id: 'sign-pdf',
  name: 'Sign PDF',
  icon: 'signature',
  desc: 'Draw, type or upload your signature and place it on pages',
  keywords: 'add signature initials autograph esign date approve',
  accept: ['pdf'],
  max: 1,
  action: 'Save signed PDF',
  long: 'This puts the look of your signature on the page. It is not a certificate-based digital signature: it does not prove who signed, or that the file stayed the same afterwards.',
  options: [],
  async view(host, [file], api) {
    const { doc, sizes } = await E.open(host, file, api, 'Adding your signature');
    const signer = new Signer(host, api, doc);
    await signer.start(sizes);
    const { board } = signer;
    return {
      data: async () => ({ items: await signer.items() }),
      shown: () => board.shown(),
      destroy: () => board.destroy(),
      board,
    };
  },
  async run([file], { items }, ctx) {
    if (!Array.isArray(items) || !items.length)
      throw new UserError('Put your signature on a page first.');
    const result = await E.put(file, items, ctx);
    const pages = result.items.map(({ page }) => page);
    ctx.note(
      'This is the look of a signature, not a certificate-based digital signature. If the receiver needs proof of who signed, ask which signing service they accept.',
    );
    return [P.out(`${file.stem}-signed`, result.bytes, `Signed on ${P.pageText(pages, 'page')}`)];
  },
});
