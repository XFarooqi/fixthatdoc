'use strict';
// The window in which a signature is drawn, typed or opened.
const DC = window.DC;
const { el } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const START = {
  how: 'draw',
  name: '',
  ink: '#1b2a6b',
  other: '#1b2a6b',
  pen: 3,
  clean: true,
};

const WORDS = {
  sign: { title: 'Your signature', name: 'Your name', ask: 'Type your name' },
  initials: { title: 'Your initials', name: 'Your initials', ask: 'Type your initials' },
};

const optionsFor = ({ name }) => [
  {
    id: 'how',
    type: 'seg',
    label: 'How',
    choices: [
      ['draw', 'Draw'],
      ['type', 'Type'],
      ['picture', 'Picture'],
    ],
  },
  { id: 'name', type: 'text', label: name, show: ({ how }) => how === 'type' },
  {
    id: 'clean',
    type: 'check',
    label: 'Remove the paper',
    help: 'Keeps only the ink of a photo or scan. Turn it off to use the picture as it is.',
    show: ({ how }) => how === 'picture',
  },
  {
    id: 'ink',
    type: 'seg',
    label: 'Ink',
    choices: [
      ['#1b2a6b', 'Blue'],
      ['#000000', 'Black'],
      ['other', 'Other'],
    ],
    show: ({ how }) => how !== 'picture',
  },
  {
    id: 'other',
    type: 'color',
    label: 'Ink colour',
    show: ({ how, ink }) => how !== 'picture' && ink === 'other',
  },
  {
    id: 'pen',
    type: 'seg',
    label: 'Pen',
    choices: [
      [2, 'Fine'],
      [3, 'Medium'],
      [5, 'Broad'],
    ],
    show: ({ how }) => how === 'draw',
  },
];

class SignatureWindow {
  /** kind: 'sign' or 'initials'. */
  constructor(kind) {
    const kept = E.keptSignatures[kind];
    this.words = WORDS[kind];
    this.options = { ...START, ...kept?.options };
    this.strokes = [...(kept?.strokes || [])];
    this.file = kept?.file || null;
    this.picture = null;
    this.latest = 0; // counts previews, only the last one is shown
    this.later = P.debounce(() => this.show(), 150);
  }

  get color() {
    return this.options.ink === 'other' ? this.options.other : this.options.ink;
  }

  get typed() {
    const text = this.options.name.trim();
    return { type: 'text', fit: true, text, italic: true, color: this.color };
  }

  /* ---------- what is in the window ---------- */

  build() {
    this.pad = E.svgEl('svg', {
      class: 'pe-pad',
      role: 'img',
      'aria-label': 'Drawing area. If you cannot draw here, use Type instead.',
    });
    this.pad.addEventListener('pointerdown', event => this.stroke(event));
    this.drawing = el(
      'div',
      {},
      el('div', { class: 'ps-line' }, this.pad),
      el(
        'div',
        { class: 'bar' },
        P.btn('Undo last stroke', 'undo-2', () => this.keepStrokes(this.strokes.slice(0, -1))),
        P.btn('Clear', 'trash-2', () => this.keepStrokes([])),
      ),
    );
    const input = el('input', {
      type: 'file',
      hidden: true,
      accept: DC.acceptAttr(['image']),
      'aria-label': 'Signature picture',
      onchange: () => {
        const [file] = input.files;
        input.value = '';
        if (!file) return;
        this.file = file;
        this.show();
      },
    });
    const choose = P.btn('Choose a picture', 'image', () => input.click());
    this.choosing = el('div', { class: 'bar' }, choose, input);
    this.preview = el('div', { class: 'ps-show', 'aria-live': 'polite' });
    const form = DC.form({ options: optionsFor(this.words) }, this.options, key =>
      key === 'name' ? this.later() : this.show(),
    );
    return el(
      'div',
      { class: 'ps-make' },
      form.firstChild,
      this.drawing,
      this.choosing,
      this.preview,
      form,
      el(
        'p',
        { class: 'pdf-hint' },
        'It stays on this device and is forgotten when you close this page.',
      ),
    );
  }

  stroke(event) {
    E.track(this.pad, event, {
      move: points => this.paint([...this.strokes, [...points]]),
      end: (points, { type }) => {
        const isDone = type !== 'pointercancel';
        this.keepStrokes(isDone ? [...this.strokes, E.thin(points, 0.4)] : this.strokes);
      },
    });
  }

  keepStrokes(strokes) {
    this.strokes = strokes;
    this.paint(strokes);
  }

  paint(strokes) {
    const ink = { type: 'pen', width: this.options.pen, color: this.color, strokes };
    this.pad.replaceChildren(...(strokes.length ? E.svgParts(E.shape(ink, 1, 1)) : []));
  }

  /** Shows what the chosen way gives so far. */
  async show() {
    const number = ++this.latest;
    const { how } = this.options;
    this.drawing.hidden = how !== 'draw';
    this.preview.hidden = how === 'draw';
    this.choosing.hidden = how !== 'picture';
    this.picture = null;
    if (how === 'draw') {
      this.paint(this.strokes);
      return;
    }
    let content;
    try {
      content = await (how === 'type' ? this.showTyped() : this.showPicture(number));
    } catch (error) {
      const style = { color: '#b3261e', padding: '8px', background: '#fff' };
      content = el('span', { style }, P.reason(error, 'This could not be used'));
    }
    if (number === this.latest) this.preview.replaceChildren(content);
  }

  showTyped() {
    if (this.typed.text) return E.textPreview(this.typed, 90);
    return el('span', {}, this.words.ask);
  }

  async showPicture(number) {
    if (!this.file) return el('span', {}, 'No picture chosen yet');
    this.preview.replaceChildren(el('span', {}, 'Working…'));
    const picture = await this.readPicture();
    if (number === this.latest) this.picture = picture;
    return E.picturePreview(picture);
  }

  readPicture() {
    return this.options.clean ? E.inkOnly(this.file) : E.picture(this.file);
  }

  /* ---------- the result ---------- */

  /** Resolves with the signature, or null when there is none. */
  async open() {
    const content = this.build();
    this.show();
    const answer = await DC.dialog(this.words.title, content, [
      ['Use this', 'ok'],
      ['Cancel', '', true],
    ]);
    this.later.stop();
    const { picture } = this;
    this.latest++;
    if (answer !== 'ok') return null;
    const { how } = this.options;
    if (how === 'draw') return this.drawn();
    return how === 'type' ? this.written() : this.opened(picture);
  }

  drawn() {
    const { strokes, options } = this;
    if (!strokes.length) return nothing('Nothing was drawn.');
    const { w, h, strokes: inBox } = E.boxed(strokes, options.pen / 2);
    const item = { type: 'pen', strokes: inBox, thick: options.pen / w, color: this.color };
    return { how: 'draw', item, aspect: w / h, options, strokes };
  }

  async written() {
    const { typed: item, options } = this;
    if (P.blank(item.text)) return nothing('Nothing was typed.');
    const text = await (await P.overlay()).text();
    const aspect = E.textAspect(text, item);
    E.refuse(text.missing);
    return { how: 'type', item, aspect, options };
  }

  async opened(preview) {
    const { file, options } = this;
    if (!file) return nothing('No picture was chosen.');
    const image = preview || (await this.readPicture());
    const aspect = image.width / image.height;
    return { how: 'picture', item: { type: 'image', image }, aspect, options, file };
  }
}

function nothing(why) {
  DC.toast(why);
  return null;
}

/** Asks for a signature or initials and keeps them. Resolves with null when the user gave none. */
E.makeSignature = async kind => {
  const made = await new SignatureWindow(kind).open();
  if (made) E.keptSignatures[kind] = made;
  return made;
};
