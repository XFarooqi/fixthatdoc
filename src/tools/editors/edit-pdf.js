'use strict';
// Edit PDF. items: see lib/items.js.
const DC = window.DC;
const { el, icon } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const TOOLS = [
  ['select', 'Select', 'mouse-pointer-2'],
  ['text', 'Text', 'type'],
  ['cover', 'Retype', 'text-cursor-input'],
  ['image', 'Picture', 'image'],
  ['highlight', 'Highlight', 'highlighter'],
  ['pen', 'Pen', 'pen-line'],
  ['rect', 'Rectangle', 'square'],
  ['ellipse', 'Ellipse', 'circle'],
  ['line', 'Line', 'minus'],
  ['arrow', 'Arrow', 'move-up-right'],
];

const NOTHING_TO_RETYPE = 'There is no text to retype at this spot. Drag a box instead.';

const START = {
  text: { size: 12, color: '#000000' },
  cover: { fill: '#ffffff', size: 12, color: '#000000' },
  highlight: { color: '#ffe94d' },
  pen: { color: '#1f4fd8', width: 2 },
  rect: { color: '#d92d20', width: 2, fill: null },
  ellipse: { color: '#d92d20', width: 2, fill: null },
  line: { color: '#d92d20', width: 2 },
  arrow: { color: '#d92d20', width: 2 },
  image: {},
};

const NEW_SIZE = { text: [220, 70], highlight: [160, 16], line: [120, 0] }; // points
const OTHER_NEW_SIZE = [120, 70];
const LARGEST_PICTURE = 0.45; // of the page
const SAMPLE = { w: 0.006, h: 0.004 }; // the area of a picked colour, as parts of the page

class Editor {
  constructor(host, api, doc) {
    Object.assign(this, { api, doc });
    this.looks = structuredClone(START);
    this.tool = 'select';
    this.picking = null; // the cover that gets a colour from the page
    this.running = P.pending();
    this.place = el('div');
    this.columns = el('div', { class: 'pe-cols' }, this.place);
    this.root = el('div', { class: 'pe' }, this.toolbar(), this.columns);
    host.append(this.root);
  }

  async start(sizes) {
    this.board = await E.board(this.place, this.doc, sizes, this.api, {
      onselect: () => this.selectionChanged(),
      oninfo: () => this.panel.showProblem(),
      onescape: () => this.leaveTool(),
    });
    this.panel = new E.ItemPanel(this.board, this.looks, item => this.pickFor(item));
    this.columns.append(this.panel.node);
    this.layer = new E.DrawLayer(this.board, {
      lookOf: tool => this.looks[tool],
      ondrawn: drawing => this.drawn(drawing),
    });
    this.use('select');
  }

  /* ---------- tools ---------- */

  toolbar() {
    this.file = el('input', {
      type: 'file',
      hidden: true,
      accept: DC.acceptAttr(['image']),
      'aria-label': 'Picture to add',
      onchange: () => {
        const [file] = this.file.files;
        this.file.value = '';
        if (file) this.running.add(this.addPicture(file));
      },
    });
    this.buttons = TOOLS.map(([tool, name, picture]) =>
      el(
        'button',
        {
          type: 'button',
          'aria-pressed': 'false',
          'data-tool': tool,
          onclick: event => this.pressed(tool, event.detail === 0),
        },
        icon(picture),
        el('span', {}, name),
      ),
    );
    const attributes = { class: 'pe-tools', role: 'group', 'aria-label': 'Tools' };
    return [el('div', attributes, this.buttons), this.file];
  }

  /** A tool was chosen. With the keyboard the item appears at once, as nobody could draw it. */
  pressed(tool, isKeyboard) {
    if (tool === 'image') this.file.click();
    else if (isKeyboard && !['select', 'pen', 'cover'].includes(tool))
      this.running.add(this.board.turned().then(() => this.addInMiddle(tool)));
    else this.use(tool);
  }

  use(tool) {
    this.tool = tool;
    if (tool !== 'pick') this.picking = null;
    this.layer.use(tool);
    for (const button of this.buttons)
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    if (tool !== 'select' && tool !== 'pick' && this.board.selected) this.board.select(null);
    this.panel.show(tool);
  }

  /** Escape goes back to selecting. True when there was a tool to leave. */
  leaveTool() {
    if (this.tool === 'select') return false;
    this.use('select');
    return true;
  }

  selectionChanged() {
    const isDrawing = ['select', 'pen', 'highlight'].includes(this.tool); // several in a row
    if (this.board.selected && !isDrawing) this.use('select');
    this.panel.show(this.tool);
  }

  /* ---------- new items ---------- */

  add(type, box, more) {
    this.board.add({ type, ...this.looks[type], ...box, ...more });
    if (type !== 'pen' && type !== 'highlight') this.use('select');
    if (type === 'text' || type === 'cover') this.panel.focusText();
  }

  /** In the middle of the page, ready for the arrow keys. */
  addInMiddle(type) {
    const page = this.board.sizeNow;
    const [width, height] = NEW_SIZE[type] || OTHER_NEW_SIZE;
    const w = width / page.w;
    const h = height / page.h;
    this.add(type, { x: 0.5 - w / 2, y: 0.5 - h / 2, w, h });
    if (type !== 'text') this.board.stage.focus(this.board.selected);
  }

  /** Something was drawn on the page, see DrawLayer. */
  drawn({ tool, item, at, isMoved }) {
    if (tool === 'pick') this.pick(at);
    else if (tool === 'cover')
      this.running.add(this.cover(isMoved ? item : { x: at[0], y: at[1], w: 0, h: 0 }));
    else if (tool === 'text') this.addText(item, at, isMoved);
    else if (tool === 'pen') {
      this.board.add(this.asParts(item));
      this.board.select(null);
    } else if (isMoved) this.add(tool, this.asParts(item));
    else if (tool !== 'highlight') this.addInMiddle(tool);
  }

  /** A box in points as parts of the page. */
  asParts(box) {
    const { w: width, h: height } = this.board.sizeNow;
    return { ...box, x: box.x / width, y: box.y / height, w: box.w / width, h: box.h / height };
  }

  /** In the drawn width, or as wide as the page allows. */
  addText({ x, y, w }, at, isMoved) {
    const page = this.board.sizeNow;
    const { size } = this.looks.text;
    const h = size * 1.2;
    const box =
      isMoved && w > size
        ? { x, y, w, h }
        : {
            x: Math.min(at[0], page.w - 40),
            y: Math.max(0, at[1] - size * 0.8),
            w: DC.clamp(page.w - at[0] - 10, 40, 260),
            h,
          };
    this.add('text', this.asParts(box), { text: '' });
  }

  async addPicture(file) {
    try {
      const image = await E.picture(file);
      await this.board.turned();
      const page = this.board.sizeNow;
      const aspect = image.width / image.height;
      const width = Math.min(
        page.w * LARGEST_PICTURE,
        page.h * LARGEST_PICTURE * aspect,
        image.width * 0.75, // 96 pixels to the inch
      );
      const w = width / page.w;
      const h = width / aspect / page.h;
      this.use('select');
      const box = { x: 0.5 - w / 2, y: 0.5 - h / 2, w, h };
      this.board.add({ type: 'image', image, aspect, ...box }, { focus: true });
      return '';
    } catch (error) {
      const problem = P.reason(error, 'This picture could not be used');
      this.api.say(problem);
      return problem;
    }
  }

  /* ---------- covers ---------- */

  pickFor(item) {
    this.picking = item;
    this.use('pick');
  }

  /** Takes the colour of the page at a place for the background of a cover. */
  pick([x, y]) {
    const { board, picking: item } = this;
    const [left, top] = [x / board.sizeNow.w - SAMPLE.w / 2, y / board.sizeNow.h - SAMPLE.h / 2];
    const { paper: fill } = E.sample(board.stage.pic, { x: left, y: top, ...SAMPLE });
    this.use('select');
    if (!item) return;
    board.select(item);
    board.set({ fill }, item);
    this.looks.cover.fill = fill;
    this.panel.show(this.tool, true);
  }

  /** The line of text at a place, in its size and style: { x, y, w, h, text, size, bold, ... }, or null. */
  async lineAt(box) {
    try {
      this.ruler ??= await (await P.overlay()).text(); // only measures text
      const { page, sizeNow } = this.board;
      return E.grab(this.ruler, await E.textLines(this.doc, page, sizeNow), box);
    } catch (error) {
      console.warn(error);
      return null;
    }
  }

  /** Covers a line of text, or an area, and puts the same text on top, ready to be changed. */
  async cover(box) {
    const { board } = this;
    const { page } = board;
    const line = await this.lineAt(box);
    if (!line && !(box.w > 3 && box.h > 3)) {
      DC.toast(NOTHING_TO_RETYPE);
      return NOTHING_TO_RETYPE;
    }
    while (page !== board.page) await board.go(page); // the user has turned the page meanwhile
    const { x, y, w, h } = this.asParts(line || box);
    const { paper, ink } = E.sample(board.stage.pic, { x, y, w, h });
    const place = { x: DC.clamp(x, 0, 1), y: DC.clamp(y, 0, 1), w, h };
    if (!line) this.add('cover', place, { fill: paper, text: '' });
    else {
      const { text, size, bold, italic, line: distance } = line;
      const style = { size, bold, italic, color: ink, ...(distance ? { line: distance } : {}) };
      this.add('cover', place, { fill: paper, text, ...style });
    }
    return '';
  }

  /** The option `items` for the run. */
  async items() {
    await this.running.all();
    await this.board.settled();
    return this.board.items();
  }
}

P.tool({
  id: 'edit-pdf',
  name: 'Edit PDF',
  icon: 'square-pen',
  desc: 'Add text, pictures, shapes and marks, or retype a line',
  keywords:
    'add write type annotate draw highlight change text whiteout correct arrow shape comment',
  accept: ['pdf'],
  max: 1,
  action: 'Save edited PDF',
  long: 'Add text, pictures, shapes and marks to any page, or cover a line and type it again. The original page stays as it is underneath.',
  options: [],
  async view(host, [file], api) {
    const { doc, sizes } = await E.open(host, file, api, 'Editing');
    const editor = new Editor(host, api, doc);
    await editor.start(sizes);
    const { board } = editor;
    return {
      data: async () => ({ items: await editor.items() }),
      shown: () => board.shown(),
      destroy: () => board.destroy(),
      board,
    };
  },
  async run([file], { items }, ctx) {
    const result = await E.put(file, items, ctx);
    const covers = result.items.filter(({ type }) => type === 'cover').map(({ page }) => page);
    const pages = new Set(result.items.map(({ page }) => page));
    if (covers.length)
      ctx.note(
        `Covered text on ${P.pageText(covers, 'page')} is hidden, not removed. It is still inside the file and can be copied out. Use Redact PDF to remove it for good.`,
      );
    const what = `${DC.plural(result.items.length, 'change')} on ${DC.plural(pages.size, 'page')}`;
    return [P.out(`${file.stem}-edited`, result.bytes, what)];
  },
});
