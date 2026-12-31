'use strict';
// The states that Undo and Redo go through. A state is { pages, selected }: the items of every page as plain data, and the
// id of the selected item or null.
const DC = window.DC;
const E = (DC.pdfEdit ||= {});

const MOST_STATES = 200;

E.History = class {
  constructor(state) {
    this.pictures = [];
    this.past = [];
    this.future = [];
    this.now = this.signed(state);
  }

  signed(state) {
    return { ...state, signature: this.signatureOf(state.pages) };
  }

  /** The items as text, to compare them. A text is as high as its lines, so its height says nothing. */
  signatureOf(pages) {
    const numberOf = picture => {
      if (!this.pictures.includes(picture)) this.pictures.push(picture);
      return this.pictures.indexOf(picture);
    };
    const comparable = item => (item.type === 'text' && !item.fit ? { ...item, h: 0 } : item);
    return JSON.stringify(
      pages.map(items => items.map(comparable)),
      (key, value) => (key === 'image' ? numberOf(value) : value),
    );
  }

  /** Takes a new state. Nothing happens when only the selection has changed. */
  add(state) {
    const next = this.signed(state);
    if (next.signature === this.now.signature) {
      this.now.selected = next.selected;
      return;
    }
    this.past.push(this.now);
    if (this.past.length > MOST_STATES) this.past.shift();
    this.now = next;
    this.future = [];
  }

  undo() {
    return this.step(this.past, this.future);
  }

  redo() {
    return this.step(this.future, this.past);
  }

  /** Returns { pages, selected, changedPage } or null. changedPage: the first page that looks different, or -1. */
  step(from, to) {
    if (!from.length) return null;
    const before = this.now;
    to.push(before);
    this.now = from.pop();
    const { pages, selected } = this.now;
    const isChanged = (items, i) =>
      this.signatureOf([items]) !== this.signatureOf([before.pages[i]]);
    return {
      pages,
      selected: selected ?? before.selected,
      changedPage: pages.findIndex(isChanged),
    };
  }
};
