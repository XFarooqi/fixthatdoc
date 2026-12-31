// Splits a piece of PostScript into words. That is all that is needed to read a Type 1 font.
import { CannotRebuild, latin } from './font-bytes.js';

const SPACE = /[\0\t\n\f\r ]/;
const END_OF_WORD = /[\0\t\n\f\r ()<>[\]{}/%]/;
const CLOSING = { '[': ']', '{': '}' };

export class PostScript {
  #waiting = null;

  constructor(bytes) {
    this.bytes = bytes;
    this.text = latin(bytes);
    this.at = 0;
  }

  /** The next word, or null at the end. Brackets are words of their own, names keep their slash. */
  next() {
    if (this.#waiting !== null) {
      const word = this.#waiting;
      this.#waiting = null;
      return word;
    }
    const { text } = this;
    this.#skipSpace();
    if (this.at >= text.length) return null;
    const from = this.at++;
    if (text[from] === '(') {
      this.#skipString();
      return text.slice(from, this.at);
    }
    if (/[[\]{}<>)]/.test(text[from])) return text[from];
    while (this.at < text.length && !END_OF_WORD.test(text[this.at])) this.at++;
    return text.slice(from, this.at);
  }

  /** Puts a word back. */
  back(word) {
    this.#waiting = word;
  }

  #skipSpace() {
    const { text } = this;
    while (this.at < text.length)
      if (SPACE.test(text[this.at])) this.at++;
      else if (text[this.at] === '%')
        while (this.at < text.length && !/[\r\n]/.test(text[this.at])) this.at++;
      else return;
  }

  #skipString() {
    for (let depth = 1; depth; this.at++) {
      const char = this.text[this.at];
      if (char === undefined) throw new CannotRebuild();
      if (char === '\\') this.at++;
      else if (char === '(') depth++;
      else if (char === ')') depth--;
    }
  }

  /** The source of the next value: a word, or everything between two brackets. */
  value() {
    this.#skipSpace();
    const from = this.at;
    const first = this.next();
    if (first === null) throw new CannotRebuild();
    const open = first in CLOSING ? [CLOSING[first]] : [];
    while (open.length) {
      const word = this.next();
      if (word === null) throw new CannotRebuild();
      if (word in CLOSING) open.push(CLOSING[word]);
      else if (word === open[open.length - 1]) open.pop();
    }
    return this.text.slice(from, this.at);
  }

  /** The numbers of a list such as [0.001 0 0 0.001 0 0]. */
  numbers() {
    return this.value().slice(1, -1).trim().split(/\s+/).map(Number);
  }

  /** "15 RD ~": the length, a word that says that data follows, one space, the data. */
  binary() {
    const length = Number(this.next());
    this.next();
    const from = this.at + 1;
    if (!(length >= 0) || from + length > this.bytes.length) throw new CannotRebuild();
    this.at = from + length;
    return this.bytes.subarray(from, this.at);
  }
}
