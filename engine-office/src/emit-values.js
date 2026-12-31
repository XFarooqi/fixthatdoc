// Numbers, colours and opacity as they stand in the content of a PDF page.

/** No page is as large as this. Beyond it numbers would get an exponent some day, and that is not a number for PDF readers. */
const LARGEST = 1e7;

/** The number itself, but 0 for what is none. A single wrong word in the content can end a page. */
export const finite = value =>
  Number.isFinite(value) ? Math.max(-LARGEST, Math.min(value, LARGEST)) : 0;

/** A number with at most two decimals. */
export function f2(value) {
  const rounded = Math.round(finite(value) * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/** The colour RRGGBB for the operators rg and RG. Anything else is black. */
export function rgb(color) {
  const digits = /^#?([0-9a-f]{6})/i.exec(color || '')?.[1] ?? '000000';
  return [0, 2, 4].map(at => f2(parseInt(digits.slice(at, at + 2), 16) / 255)).join(' ');
}

/** An opacity between 0 and 1. What is missing or broken counts as opaque. */
export const opacityOf = value => (Number.isFinite(value) ? Math.max(0, Math.min(value, 1)) : 1);

/** The graphics states that make shapes transparent. Each pair of values is in the file only once. */
export class Opacities {
  constructor(context) {
    this.context = context;
    this.states = new Map();
  }

  /** { name, ref } of the state for areas and lines with these opacities, or null when both are opaque. */
  stateFor(fill, stroke) {
    if (fill >= 1 && stroke >= 1) return null;
    const entries = { Type: 'ExtGState', ca: Number(f2(fill)), CA: Number(f2(stroke)) };
    const key = `${entries.ca} ${entries.CA}`;
    if (!this.states.has(key)) {
      const ref = this.context.register(this.context.obj(entries));
      this.states.set(key, { name: 'G' + (this.states.size + 1), ref });
    }
    return this.states.get(key);
  }
}
