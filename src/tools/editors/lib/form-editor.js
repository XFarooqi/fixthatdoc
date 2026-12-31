'use strict';
// The view of Fill form: the page with its fields on it, and beside it a list of the same fields with their names. Both stay
// in step. The picture of the page is not an imitation: the page is filled by the same code as the result and then drawn.
const DC = window.DC;
const { el } = DC;
const P = (DC.pdf ||= {});
const F = (DC.pdfForm ||= {});

const WAIT = 300; // milliseconds without typing before the page is drawn again
const PICTURE = { smallest: 1100, largest: 2000 }; // pixels of its longer side

const WARNINGS = {
  signed:
    'This file already has a digital signature. Filling in fields can make that signature invalid. Work on a copy, or ask the signer to sign again.',
  xfa: 'This form also has an Adobe XFA layer, which is left out of the result. The normal fields below are kept.',
  scripts:
    'This form uses scripts to calculate or check some fields. Scripts do not run here, so fill in totals yourself.',
};

const warning = (...content) => el('div', { class: 'msg warn' }, ...content);

function warningsOf(about) {
  const texts = Object.keys(WARNINGS)
    .filter(kind => about[kind])
    .map(kind => WARNINGS[kind]);
  if (texts.length < 2) return texts.map(text => warning(text));
  const items = texts.map(text => el('li', {}, text));
  return [warning(el('ul', {}, items))];
}

/** In the order in which people read them. Fields in about the same line go from left to right. */
function inReadingOrder(fields) {
  const place = field => {
    const { page, x, y } = F.firstShown(field);
    return page * 1e6 + Math.round(y * 200) * 1e3 + x * 900;
  };
  return [...fields].sort((a, b) => place(a) - place(b));
}

class FormEditor {
  constructor(host, api, { bytes, info, pages, fields, isSigned }) {
    Object.assign(this, { host, api, bytes, info, pages });
    this.controls = new F.Controls(fields, {
      onchange: () => this.changed(),
      onfocus: (field, widget) => this.showPageOf(field, widget),
    });
    this.fields = fields;
    this.page = -1;
    this.drawnPage = -1;
    this.edits = 0; // counts changes, to see whether a picture is up to date
    this.latest = 0; // counts drawings, only the last one is shown
    this.picture = null;
    this.onPage = []; // [field, control]
    this.parts = new Map();
    this.later = P.debounce(() => this.draw(), WAIT);
    this.build(warningsOf({ ...info, signed: isSigned }));
  }

  build(warnings) {
    this.layer = el('div', { style: { position: 'absolute', inset: '0' } });
    this.frame = el('div', { class: 'st-frame' }, this.layer);
    this.message = el('div', { 'aria-live': 'polite' });
    this.position = el('span', {});
    this.previous = P.ghost('Previous page', 'chevron-left', () => this.go(this.page - 1));
    this.next = P.ghost('Next page', 'chevron-right', () => this.go(this.page + 1));
    this.undo = P.btn('Undo all my entries', 'undo-2', () => this.controls.reset());
    this.undo.disabled = true;
    const bar = el(
      'div',
      { class: 'pdf-bar' },
      this.pages.length > 1 && [this.previous, this.position, this.next],
      el('span', { class: 'sp' }),
      this.undo,
    );
    const stage = el('div', { class: 'stage' }, this.frame);
    this.host.append(
      el(
        'div',
        { class: 'pe pf' },
        warnings,
        el('div', { class: 'pe-cols' }, el('div', {}, bar, stage, this.message), this.list()),
        this.controls.suggestions,
      ),
    );
  }

  list() {
    const list = el('div', { class: 'pf-list' });
    let page = -1;
    for (const field of inReadingOrder(this.fields)) {
      const first = F.firstShown(field);
      if (first.page !== page && this.pages.length > 1)
        list.append(el('h2', {}, `Page ${first.page + 1}`));
      ({ page } = first);
      list.append(this.controls.row(field));
    }
    if (this.info.fields.some(({ type }) => type === 'signature'))
      list.append(
        el(
          'p',
          { class: 'pdf-hint' },
          'This form has a place for a signature. Save it here first, then open the result in Sign PDF.',
        ),
      );
    return list;
  }

  changed() {
    this.edits++;
    this.undo.disabled = !Object.keys(this.controls.changed()).length;
    this.api.changed();
    this.later();
  }

  /* ---------- pages ---------- */

  start() {
    this.go(Math.min(...this.fields.map(field => F.firstShown(field).page)));
  }

  /** Shows another page. Resolves when it is drawn. */
  async go(wanted) {
    const { length } = this.pages;
    const page = DC.clamp(wanted, 0, length - 1);
    if (page === this.page) return;
    this.page = page;
    this.position.textContent = `Page ${page + 1} of ${length}`;
    this.previous.disabled = !page;
    this.next.disabled = page === length - 1;
    this.later.stop();
    this.placeFields();
    if (!this.picture) this.shape(this.pages[page].w, this.pages[page].h);
    this.wait(!this.picture); // without a picture the fields show their values themselves
    await this.draw();
  }

  async showPageOf(field, widget = F.firstShown(field)) {
    if (field.widgets.some(({ page, hidden }) => page === this.page && !hidden)) return;
    await this.go(widget.page);
    this.controls.mark(field, true);
  }

  /** Puts the fields of the page on it. */
  placeFields() {
    for (const [field, control] of this.onPage) this.controls.remove(field, control);
    this.onPage = this.fields.flatMap(field =>
      [...field.widgets.entries()]
        .filter(([, { page, hidden }]) => page === this.page && !hidden)
        .map(([number, widget]) => [field, this.control(field, widget, number)]),
    );
    this.layer.replaceChildren(...this.onPage.map(([, { node }]) => node));
  }

  control(field, widget, number) {
    const isWritten = F.WRITTEN.has(field.type);
    const control = isWritten ? this.controls.written(field) : this.controls.box(field, widget);
    const { node } = control;
    if (isWritten) this.styleText(node, field, widget);
    const name = F.title(field) + (F.isOneOf(field) ? `: ${widget.label || widget.on}` : '');
    node.classList.add('pf-in');
    node.setAttribute('aria-label', name);
    node.title = name;
    Object.assign(node.dataset, { field: field.name, box: String(number) });
    const percent = share => `${share * 100}%`;
    Object.assign(node.style, {
      left: percent(widget.x),
      top: percent(widget.y),
      width: percent(widget.w),
      height: percent(widget.h),
    });
    control.wait = isOn => node.classList.toggle('wait', isOn);
    return control;
  }

  styleText({ style }, { size, align }, { H: height }) {
    const { w: width, unit } = this.pages[this.page];
    const points = size || Math.min(12, height * 0.7);
    style.fontSize = `${(points / (width / unit)) * 100}cqw`; // sizes in the file count in units of the page
    if (align !== 'left') style.textAlign = align;
  }

  wait(isOn) {
    for (const [, control] of this.onPage) control.wait(isOn);
  }

  /* ---------- the picture ---------- */

  /** Gives the frame the shape of a page, so that the fields are in place before the page is drawn. */
  shape(width, height) {
    this.frame.style.setProperty('--ar', width / height);
    this.frame.style.aspectRatio = `${width} / ${height}`;
  }

  /** The page alone, so that large files stay quick: { bytes, info, at }, `at` is its place in `bytes`. */
  partOf(page) {
    if (!this.parts.has(page)) this.parts.set(page, this.readPart(page));
    return this.parts.get(page);
  }

  async readPart(page) {
    let { bytes } = this;
    if (this.pages.length > 1)
      try {
        bytes = await P.sub(bytes, [page]);
      } catch (error) {
        console.warn(error);
        return { bytes, info: this.info, at: page };
      }
    return { bytes, info: await P.engine('formInfo', { bytes }), at: 0 };
  }

  /** Draws the page with the values so far. */
  async draw() {
    const { page, edits } = this;
    const number = ++this.latest;
    const isLatest = () => number === this.latest;
    const values = this.controls.changed();
    try {
      const { bytes, info, at } = await this.partOf(page);
      const known = new Set(info.fields.map(({ name }) => name));
      const own = Object.entries(values).filter(([name]) => known.has(name));
      const filled = await F.fill(bytes, info, Object.fromEntries(own));
      if (!isLatest()) return;
      if (!(await this.show(filled.bytes, at, page, isLatest))) return;
      if (edits === this.edits) this.wait(false); // else the next picture shows what was typed meanwhile
      this.message.replaceChildren();
      if (filled.cut.length)
        this.message.append(
          warning(`Does not fit in its box, so a part will not show: ${filled.cut.join(', ')}.`),
        );
    } catch (error) {
      if (!isLatest()) return;
      this.message.replaceChildren(warning(P.reason(error, 'The preview could not be drawn')));
      if (this.drawnPage !== page) await this.showAsInFile(page, values, isLatest);
    }
  }

  /** At least the right page as it is in the file. Fields with other values than there show them themselves. */
  async showAsInFile(page, values, isLatest) {
    try {
      if (!(await this.show(this.bytes, page, page, isLatest))) return;
      for (const [{ name, stale }, control] of this.onPage) control.wait(stale || name in values);
    } catch (error) {
      console.warn(error);
    }
  }

  /** Shows page `at` of a file as the picture of `page`. Returns false when it is no longer wanted. */
  async show(bytes, at, page, isLatest) {
    const document = await P.view(bytes, { own: bytes !== this.bytes });
    try {
      const wanted = Math.round(this.host.clientWidth * (devicePixelRatio || 1) * 1.3);
      const maxSide = DC.clamp(wanted, PICTURE.smallest, PICTURE.largest);
      const canvas = await P.canvas(document, at, { maxSide });
      if (!isLatest()) {
        P.free(canvas);
        return false;
      }
      canvas.classList.add('st-pic');
      this.shape(canvas.width, canvas.height);
      this.frame.prepend(canvas);
      this.picture?.remove();
      P.free(this.picture);
      this.picture = canvas;
      this.drawnPage = page;
      return true;
    } finally {
      P.close(document);
    }
  }

  destroy() {
    this.latest++;
    this.later.stop();
    P.free(this.picture);
    this.parts.clear();
  }
}

F.edit = async (host, file, api) => {
  const bytes = await P.open(file, api);
  const info = await P.engine('formInfo', { bytes });
  const fields = info.fields.filter(field => F.FILLABLE.has(field.type) && F.isShown(field));
  if (!fields.length) F.refuseEmptyForm(info);
  const { pages } = await P.info(bytes);
  const isSigned = file.signed || info.signed;
  const editor = new FormEditor(host, api, { bytes, info, pages, fields, isSigned });
  editor.start();
  return {
    data: () => ({ values: editor.controls.changed() }),
    destroy: () => editor.destroy(),
  };
};
