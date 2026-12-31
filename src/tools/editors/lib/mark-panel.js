'use strict';
// The panel beside the page of Sign PDF: the date, the colour of the ink, and the other pages of the selected mark.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const ALSO_ON = 'Also put it on pages';

const warning = (kind, text) => el('div', { class: `msg ${kind}` }, text);

E.MarkPanel = class {
  /** signer: the editor of Sign PDF, see sign-pdf.js. */
  constructor(signer) {
    this.signer = signer;
    this.node = el('div', { class: 'pe-panel' });
    this.shown = undefined;
  }

  get board() {
    return this.signer.board;
  }

  /** Shows the selected mark. Nothing happens when it is shown already, unless isForced. */
  show(isForced = false) {
    const item = this.board.selected;
    if (!isForced && this.shown === item) return;
    this.shown = item;
    if (item)
      this.node.replaceChildren(
        el('h2', {}, E.MARKS[item.kind].name),
        ...this.look(item),
        ...(this.board.sizes.length > 1 ? this.pages(item) : []),
        P.btn('Delete', 'trash-2', () => this.board.remove(item)),
      );
    else
      this.node.replaceChildren(
        el('h2', {}, 'How it works'),
        el(
          'p',
          {},
          'Tap a card above to put your signature, your initials or the date on the page. Then drag it into place, or pull a corner to change its size.',
        ),
      );
  }

  /* ---------- text and colour ---------- */

  look(item) {
    const dates = E.dateFormats(new Date());
    const isDate = item.kind === 'date';
    const options = [
      isDate &&
        dates.includes(item.text) && {
          id: 'style',
          type: 'select',
          label: 'Date looks like',
          choices: dates.map((date, i) => [i, date]),
        },
      isDate && { id: 'text', type: 'text', label: 'Text' },
      item.type !== 'image' && { id: 'color', type: 'color', label: 'Ink colour' },
    ].filter(Boolean);
    if (!options.length) return [];
    const problem = el('div', { 'aria-live': 'polite' });
    const values = { text: item.text, color: item.color || '#000000', style: E.dateStyle };
    const form = DC.form({ options }, values, key => {
      if (key === 'color') this.board.set({ color: values.color }, item);
      else if (key === 'style') {
        E.dateStyle = values.style;
        this.signer.showCards();
        values.text = dates[values.style];
        form.querySelector('#o-text').value = values.text;
      }
      if (key !== 'color') this.signer.running.add(this.write(item, values.text, problem));
    });
    return [form, problem];
  }

  /** Gives a mark another text at the same height. */
  async write(item, text, problem) {
    if (!text.trim()) return;
    const ruler = await this.signer.ruler();
    const aspect = E.textAspect(ruler, { ...item, text });
    const { w: width, h: height } = this.board.sizeNow;
    this.board.set({ text, aspect, w: Math.min(1, (item.h * height * aspect) / width) }, item);
    const missing = [...(ruler.missing || [])].slice(0, 12);
    problem.replaceChildren(
      ...(missing.length
        ? [warning('warn', `No built-in font has ${missing.join(' ')}. Take that out.`)]
        : []),
    );
  }

  /* ---------- other pages ---------- */

  pages(item) {
    const now = this.signer.pagesOf(item);
    const count = this.board.sizes.length;
    const problem = el('div', { 'aria-live': 'polite' });
    const spread = text => {
      try {
        this.signer.spread(item, P.pages(text, count, { allowEmpty: false }));
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
        problem.replaceChildren(warning('bad', error.message));
      }
    };
    const field = el('input', {
      type: 'text',
      id: 'ps-pages',
      placeholder: 'For example 1-3, last',
      autocomplete: 'off',
      onkeydown: event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        spread(field.value);
      },
    });
    const help =
      now.length > 1
        ? `It is on ${P.pageText(now, 'page')} now. After moving it, press a button again to move the others too.`
        : 'Same place and size on every page you choose.';
    return [
      el(
        'div',
        { class: 'f' },
        el('label', { class: 'lb', for: 'ps-pages' }, ALSO_ON),
        field,
        el('small', {}, help),
      ),
      problem,
      el(
        'div',
        { class: 'bar' },
        P.btn('These pages', null, () => spread(field.value)),
        P.btn(`All ${count} pages`, null, () => spread('all')),
      ),
    ];
  }

  /** The button beside the field is easy to overlook, and then the mark would be missing on the pages in it. */
  spreadToTypedPages() {
    const text = this.node.querySelector('#ps-pages')?.value.trim();
    if (!text) return;
    try {
      const pages = P.pages(text, this.board.sizes.length, { allowEmpty: false });
      this.signer.spread(this.board.selected, pages);
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      throw new UserError(`${ALSO_ON}: ${error.message}`);
    }
  }
};
