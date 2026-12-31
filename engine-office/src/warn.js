// What a conversion could not keep. Readers and writers report short codes; the page turns them into sentences.
export class Warn {
  constructor() {
    this.m = new Map();
  }
  add(c, n = 1, name) {
    if (!n) return this;
    const x = this.m.get(c) || { c, n: 0, names: new Set() };
    x.n += n;
    if (name !== undefined && name !== '') x.names.add(String(name));
    this.m.set(c, x);
    return this;
  }
  take(list) {
    for (const w of list || []) {
      this.add(w.c, w.n);
      for (const s of w.names) this.m.get(w.c).names.add(s);
    }
    return this;
  }
  list() {
    return [...this.m.values()].map(x => ({ c: x.c, n: x.n, names: [...x.names] }));
  }
}
