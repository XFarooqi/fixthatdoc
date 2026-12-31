'use strict';
// Draws the values of a form into their boxes. Other programs show these pictures of the values, not the values themselves.
const DC = window.DC;
const F = (DC.pdfForm ||= {});
const E = (DC.pdfEdit ||= {});

const SMALLEST = 4; // points
const CHOSEN = [0.6, 0.757, 0.855]; // the colour behind a chosen line of a list

/** The largest size up to `size` at which the text fits, and whether it does at all: [size, fits]. */
function fitted(size, fits) {
  let tried = size;
  while (tried > SMALLEST && !fits(tried)) tried = Math.max(SMALLEST, tried * 0.95);
  return [tried, fits(tried)];
}

/** One box with its value. The methods return false when a part of the value does not fit even at the smallest size. */
class Look {
  constructor(text, overlay, field, { W: width, H: height, border }, value) {
    Object.assign(this, { text, overlay, field, width, height, value });
    this.border = border || 0;
    this.page = overlay.page(width, height);
    this.inset = Math.max(2, this.border * 2);
    this.room = Math.max(1, width - 2 * this.inset);
    this.isRightToLeft = E.rtl(F.listOf(value).join(' '));
    this.align = field.align === 'left' && this.isRightToLeft ? 'right' : field.align;
  }

  style(size) {
    const { bold, color } = this.field;
    return { size, bold, color };
  }

  widthOf(text, size) {
    return this.text.measure(text, this.style(size)).width;
  }

  write(text, size, x, y, align = this.align) {
    this.text.draw(this.page, text, { ...this.style(size), x, y, align });
  }

  /** Where text starts, ends or has its middle, whichever its alignment asks for. */
  anchor(align = this.align) {
    if (align === 'left') return this.inset;
    return align === 'right' ? this.width - this.inset : this.width / 2;
  }

  /** The baseline of a line in the middle of the box. */
  middle(text, size) {
    const { ascent, descent } = this.text.measure(text, this.style(size));
    return (this.height - ascent - descent) / 2 + descent;
  }

  /** The size for a single line when the form leaves it open. */
  get lineSize() {
    return this.field.size || Math.min(14, (this.height - 2 * this.border) / 1.3);
  }

  draw() {
    const { type, comb, max, multiline } = this.field;
    if (type === 'list') return this.list();
    let text = type === 'select' ? F.shownAs(this.field, this.value) : String(this.value ?? '');
    if (type === 'password') text = '*'.repeat([...text].length);
    if (!text) return true;
    if (comb && max > 0) return this.cells([...text]);
    return multiline ? this.lines(text) : this.line(text);
  }

  line(text) {
    const [size, fits] = fitted(this.lineSize, tried => this.widthOf(text, tried) <= this.room);
    this.write(text, size, this.anchor(), this.middle(text, size));
    return fits;
  }

  /** One letter in each of the cells of the box. */
  cells(letters) {
    const { max, align } = this.field;
    const cell = this.width / max;
    const [size, fits] = fitted(this.lineSize, tried =>
      letters.every(letter => this.widthOf(letter, tried) <= cell),
    );
    const free = max - letters.length;
    const first = { center: Math.floor(free / 2), right: free }[align] ?? 0;
    const y = this.middle(letters.join(''), size);
    letters.forEach((letter, i) => {
      const x = (first + i + 0.5) * cell;
      if (letter.trim())
        this.write(letter, size, this.isRightToLeft ? this.width - x : x, y, 'center');
    });
    return fits;
  }

  lines(text) {
    const [size, fits] = fitted(this.field.size || 12, tried => this.wrapped(text, tried).fits);
    const { rows, ascent, lead } = this.wrapped(text, size);
    rows.forEach((row, i) => {
      const y = this.height - this.border - 1 - ascent - lead * i;
      if (row.trim() && y > -size) this.write(row, size, this.anchor(), y);
    });
    return fits;
  }

  wrapped(text, size) {
    const style = this.style(size);
    const rows = text
      .split('\n')
      .flatMap(line => (line ? this.text.wrap(line, this.room + 0.01, style) : ['']));
    const { ascent, descent } = this.text.measure(text.replace(/\n/g, ' '), style);
    const lead = Math.max(size * 1.16, ascent + descent);
    const height = ascent + descent + lead * (rows.length - 1);
    const fits =
      height <= this.height - 2 * this.border - 2 &&
      rows.every(row => this.widthOf(row, size) <= this.room + 0.6);
    return { rows, ascent, lead, fits };
  }

  /** The lines of a list from the top, or from further down when the first chosen one would not show otherwise. */
  list() {
    const { width, height, border } = this;
    const { options, size: given } = this.field;
    const size = given || DC.clamp(height / Math.max(1, options.length) / 1.2, 6, 12);
    const { ascent, descent } = this.text.measure('Ag', this.style(size));
    const lead = Math.max(size * 1.18, ascent + descent);
    const rows = Math.max(1, Math.floor((height - 2 * border) / lead + 0.01));
    const values = F.listOf(this.value);
    const chosen = [...options.keys()].filter(i => values.includes(options[i][0]));
    const top = chosen[0] >= rows ? Math.min(chosen[0], options.length - rows) : 0;
    options.slice(top, top + rows + 1).forEach(([, label], row) => {
      const y = height - border - lead * (row + 1);
      if (chosen.includes(top + row))
        this.page.drawRectangle({
          x: border,
          y,
          width: width - 2 * border,
          height: lead,
          color: this.overlay.L.rgb(...CHOSEN),
        });
      const align = E.rtl(label) ? 'right' : this.align;
      this.write(
        label,
        size,
        this.anchor(align),
        y + descent + (lead - ascent - descent) / 2,
        align,
      );
    });
    return chosen.every(i => i >= top && i < top + rows);
  }
}

/** Draws a value on a new page of the overlay. Returns false when a part of it does not show. */
F.drawValue = (text, overlay, field, widget, value) =>
  new Look(text, overlay, field, widget, value).draw();
