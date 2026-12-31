// Text engine: font fallback, bidi (UAX#9), HarfBuzz shaping, line breaking, visual reordering.
import bidiFactory from 'bidi-js';
import { graphemes } from './graphemes.js';
import { ARABIC, CJK, HEBREW, RTL, baseDirection, isUrdu } from './writing.js';
const bidi = bidiFactory();

const MARK = /\p{M}|\u200c|\u200d|\ufe0f/u;

export const FAMILIES = {
  sans: {
    r: ['Carlito-Regular'],
    b: ['Carlito-Bold'],
    i: ['Carlito-Italic'],
    bi: ['Carlito-BoldItalic'],
  },
  arial: {
    r: ['Arimo-VF', 400],
    b: ['Arimo-VF', 700],
    i: ['Arimo-Italic-VF', 400],
    bi: ['Arimo-Italic-VF', 700],
  },
  serif: { r: ['Tinos-Regular'], b: ['Tinos-Bold'], i: ['Tinos-Italic'], bi: ['Tinos-BoldItalic'] },
  mono: {
    r: ['Cousine-Regular'],
    b: ['Cousine-Bold'],
    i: ['Cousine-Regular'],
    bi: ['Cousine-Bold'],
  },
  naskh: { r: ['NotoNaskhArabic', 400], b: ['NotoNaskhArabic', 700] },
  nastaliq: { r: ['NotoNastaliqUrdu', 400], b: ['NotoNastaliqUrdu', 700] },
  symbols: { r: ['Symbols'] },
};
export function familyOf(name) {
  const n = (name || '').toLowerCase();
  if (/cour|consol|mono|menlo|code|lucida con/.test(n)) return 'mono';
  if (
    /times|cambria|georgia|garamond|roman|palatino|book ant|bookman|century|serif(?!.*sans)|constantia|didot|baskerville|minion/.test(
      n,
    ) &&
    !/sans/.test(n)
  )
    return 'serif';
  if (
    /arial|helvet|verdana|tahoma|segoe|liberation sans|roboto|inter|open sans|system-ui|trebuchet|dejavu|arimo|-apple/.test(
      n,
    )
  )
    return 'arial';
  return 'sans';
}
export const arabicFamilyOf = (name, urduNastaliq, text) =>
  /nastal|noori|jameel|urdu typeset/i.test(name || '') || (urduNastaliq && isUrdu(text))
    ? 'nastaliq'
    : 'naskh';

/** No word is as long as this, in UTF-16 units. */
const LONGEST_TOKEN = 400;

/** Letters with separate accents, as macOS writes them. Many fonts only have the letter that is both in one. */
const SEPARATE_ACCENTS = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]\p{M}+/gu;
/** Accents that stand alone in the fonts for Arial, but not in those for Calibri. */
const ACCENTS = /[\u0300-\u036f]|[\u1ab0-\u1aff]|[\u1dc0-\u1dff]|[\u20d0-\u20ff]/;

export class TextEngine {
  // getBytes(file) -> Promise<Uint8Array>; opts: { defaultFont, urduNastaliq, rasterFallback(text, style) }
  constructor(HBFont, getBytes, opts = {}) {
    this.HBFont = HBFont;
    this.getBytes = getBytes;
    this.opts = opts;
    this.fonts = {};
    this.cache = new Map();
    this.missing = new Set();
    this.raw = {};
    this.base = opts.base || 'sans';
  }
  async load(family, style) {
    const F = FAMILIES[family];
    const key = F[style] ? style : style[0] === 'b' && F.b ? 'b' : 'r';
    const id = family + '-' + key;
    if (this.fonts[id]) return;
    const [file, wght] = F[key];
    let bytes;
    try {
      bytes = this.raw[file] ||= await this.getBytes(file);
    } catch {
      return;
    }
    if (!bytes) return;
    this.fonts[id] = Object.assign(new this.HBFont(bytes, wght ? { wght } : null), {
      id,
      file,
      bytes,
      pin: wght ? { wght } : null,
      family,
    });
  }
  async prepare(styles, text) {
    const need = new Set([this.base + '-r']);
    const ar = ARABIC.test(text);
    for (const s of styles) {
      const st = (s.b ? 'b' : '') + (s.i ? 'i' : '') || 'r';
      need.add(familyOf(s.font || this.opts.defaultFont) + '-' + st);
      if (ar) {
        need.add('naskh-' + (s.b ? 'b' : 'r'));
        if (
          /nastal|noori|jameel|urdu typeset/i.test((s.csFont || '') + (s.font || '')) ||
          this.opts.urduNastaliq
        )
          need.add('nastaliq-' + (s.b ? 'b' : 'r'));
      }
    }
    need.add('symbols-r');
    if (ACCENTS.test(text)) need.add('arial-r');
    await Promise.all([...need].map(k => this.load(...k.split('-'))));
  }
  font(family, s) {
    const F = this.fonts,
      st = (s.b ? 'b' : '') + (s.i ? 'i' : '') || 'r';
    return F[family + '-' + st] || F[family + '-' + (s.b ? 'b' : 'r')] || F[family + '-r'];
  }
  // choose font for a code point given style; returns null when nothing covers it
  pick(cp, ch, s, arabicCtx, ptext) {
    const lat = this.font(familyOf(s.font || this.opts.defaultFont), s) || this.font(this.base, s);
    if (ARABIC.test(ch) || arabicCtx) {
      const af =
        this.font(arabicFamilyOf(s.csFont || s.font, this.opts.urduNastaliq, ptext), s) ||
        this.font('naskh', s);
      if (af && af.has(cp)) return af;
    }
    if (lat.has(cp)) return lat;
    for (const f of [this.base, 'sans', 'arial', 'naskh', 'symbols']) {
      const g = this.font(f, s);
      if (g && g.has(cp)) return g;
    }
    return null;
  }
  shape(font, text, rtl, script, lang) {
    const k = font.id + (rtl ? '<' : '>') + (lang || '') + '|' + text;
    let r = this.cache.get(k);
    if (r) return r;
    const gl = font.shape(text, rtl, script, lang);
    // one unit per cluster, in visual order. Units with several glyphs or with GPOS offsets become composite glyphs in the PDF font.
    const starts = [...new Set(gl.map(g => g.cl))].sort((a, b) => a - b);
    const endOf = {};
    starts.forEach((c, i) => (endOf[c] = i + 1 < starts.length ? starts[i + 1] : text.length));
    const units = [];
    let u = null,
      pen = 0;
    for (const g of gl) {
      if (!u || u.cl !== g.cl) {
        u = { cl: g.cl, t: text.slice(g.cl, endOf[g.cl]), parts: [], ax: 0 };
        units.push(u);
        pen = 0;
      }
      u.parts.push({ g: g.g, x: pen + g.dx, y: g.dy });
      pen += g.ax;
      u.ax = pen;
    }
    for (const u of units) {
      const p = u.parts[0];
      u.simple = u.parts.length === 1 && !p.x && !p.y;
      u.g = p.g;
      u.key = u.simple
        ? String(p.g)
        : u.ax + ':' + u.parts.map(p => p.g + ',' + p.x + ',' + p.y).join(';');
    }
    let w = 0;
    for (const g of gl) w += g.ax;
    r = { gl: units, w: w / font.upem };
    this.cache.set(k, r);
    return r;
  }
  // runs -> tokens. run: {x, ...style} | {img} | {tab} | {br}
  tokenize(runs, rtl) {
    let text = '';
    const styleAt = [];
    const objs = {};
    for (const r of runs) {
      if (r.img) {
        objs[text.length] = r;
        styleAt.push(r);
        text += '\uFFFC';
      } else if (r.tab) {
        styleAt.push(r);
        text += '\t';
      } else if (r.br) {
        styleAt.push(r);
        text += '\u2028';
      } else if (r.x) {
        const x = r.x
          .replace(/[\n\r]+/g, ' ')
          .replace(/\u00ad/g, '')
          .replace(SEPARATE_ACCENTS, letter => letter.normalize('NFC'));
        for (let i = 0; i < x.length; i++) styleAt.push(r);
        text += x;
      }
    }
    const isR = rtl === undefined || rtl === null ? baseDirection(text) : rtl;
    const needBidi = isR || RTL.test(text) || /[\u202a-\u202e\u2066-\u2069\u200f]/.test(text);
    const emb = needBidi ? bidi.getEmbeddingLevels(text, isR ? 'rtl' : 'ltr') : null;
    const lv = i => (emb ? emb.levels[i] : 0);
    const urdu = isUrdu(text),
      tokens = [];
    let cur = null;
    const flush = () => {
      if (cur) {
        this.finish(cur, urdu);
        tokens.push(cur);
        cur = null;
      }
    };
    let prevArabic = false;
    for (let i = 0; i < text.length;) {
      const cp = text.codePointAt(i),
        ch = String.fromCodePoint(cp),
        n = ch.length,
        s = styleAt[i],
        level = lv(i);
      if (ch === '\uFFFC' && objs[i]) {
        flush();
        tokens.push({
          kind: 'img',
          at: i,
          img: objs[i].img,
          w: objs[i].img.w,
          level,
          s,
          brk: true,
        });
        i += n;
        continue;
      }
      if (ch === '\t') {
        flush();
        tokens.push({
          kind: 'tab',
          at: i,
          w: 0,
          level: isR ? 1 : 0,
          s,
          font: this.font(this.base, s),
          size: s.size,
          brk: true,
        });
        i += n;
        continue;
      }
      if (ch === '\u2028') {
        flush();
        tokens.push({
          kind: 'br',
          at: i,
          w: 0,
          level: isR ? 1 : 0,
          s,
          font: this.font(this.base, s),
          size: s.size,
        });
        i += n;
        continue;
      }
      if (/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(ch) || cp < 32) {
        if (ch === '\u200b') {
          flush();
          if (tokens.length) tokens[tokens.length - 1].brk = true;
        }
        i += n;
        continue;
      }
      const space =
        ch === ' ' || ch === '\u3000' || (ch >= '\u2000' && ch <= '\u200a' && ch !== '\u2007');
      if (ARABIC.test(ch)) prevArabic = true;
      else if (/\p{L}/u.test(ch)) prevArabic = false;
      // neutral characters inside an Arabic stretch take the Arabic font only at RTL levels
      const arCtx = prevArabic && (level & 1) === 1 && !/[0-9]/.test(ch);
      const font =
        cur && MARK.test(ch) && cur.font && cur.font.has(cp)
          ? cur.font
          : this.pick(cp, ch, s, arCtx, text);
      if (MARK.test(ch) && !font && cur) {
        if (!cur.font) cur.text += ch;
        /* keep vowel signs inside rasterised words */ this.missing.add(ch);
        i += n;
        continue;
      }
      if (!font && this.opts.dropMissing) {
        this.missing.add(ch);
        i += n;
        continue;
      }
      const cjk = CJK.test(ch);
      const isSame =
        cur &&
        cur.kind === (space ? 'space' : 'word') &&
        cur.s === s &&
        cur.level === level &&
        cur.font === font &&
        !cur.brk &&
        !(cjk && cur.cjk);
      // A text without any space, such as a file for programs, comes in pieces. Otherwise the whole rest would be shaped again for
      // every line.
      const goesOn =
        isSame &&
        cur.text.length >= LONGEST_TOKEN &&
        /[\p{L}\p{N}\p{P}]/u.test(ch) &&
        !cur.text.endsWith('\u200d');
      const joins = isSame && !goesOn;
      if (!joins) {
        if (cur && space !== (cur.kind === 'space') && !space) cur.brk = true;
        if (cur && cjk) cur.brk = true;
        flush();
        cur = {
          kind: space ? 'space' : 'word',
          text: '',
          at: i,
          level,
          s,
          font,
          cjk,
          size: s.size,
          goesOn,
        };
      }
      if (!font) this.missing.add(ch);
      cur.text += ch;
      if (
        /[-\u2010\u2013\u2014/\\?&]/.test(ch) &&
        cur.text.length > 1 &&
        /[\p{L}\p{N}]/u.test(text[i + n] || '') &&
        /\p{L}/u.test(cur.text)
      )
        cur.brk = true;
      i += n;
    }
    flush();
    for (let i = 0; i < tokens.length; i++)
      if (tokens[i].kind === 'space') {
        tokens[i].brk = true;
        if (i) tokens[i - 1].softEnd = true;
      }
    return { tokens, rtl: isR, text };
  }
  finish(t, urdu) {
    const s = t.s;
    t.fs = t.size * (s.sup || s.sub ? 0.65 : 1);
    t.rise = s.sup ? t.size * 0.33 : s.sub ? -t.size * 0.14 : 0;
    if (!t.font) {
      // no bundled font covers this text: rasterise with the device's own fonts and keep the text invisible underneath
      const f = this.opts.rasterFallback;
      const im = f && f(t.text, t);
      if (im) {
        t.raster = im;
        t.w = im.w;
        t.font = this.font(this.base, s);
        return;
      }
      t.font = this.font(this.base, s);
    }
    const rtl = (t.level & 1) === 1,
      ar = ARABIC.test(t.text),
      he = HEBREW.test(t.text);
    const r = this.shape(
      t.font,
      s.caps ? t.text.toUpperCase() : t.text,
      rtl,
      ar ? 'Arab' : he ? 'Hebr' : undefined,
      ar ? (urdu ? 'ur' : 'ar') : undefined,
    );
    t.gl = r.gl;
    t.w = r.w * t.fs + (s.spacing || 0) * r.gl.length;
  }
  /** The width of a text in the style of a token. It keeps nothing, because splitToken asks for texts that are not used. */
  widthOf(t, text) {
    const part = { ...t, text };
    const { cache } = this;
    this.cache = new Map();
    this.finish(part, false);
    this.cache = cache;
    return part.w;
  }
  /** About how many UTF-16 units of a word fit into `avail` points, by the widths of its glyphs. */
  estimateFit(t, avail) {
    if (t.raster) return Math.floor((t.text.length * avail) / t.w);
    const isRtl = (t.level & 1) === 1;
    let count = 0;
    let width = 0;
    for (let at = 0; at < t.gl.length; at++) {
      const unit = t.gl[isRtl ? t.gl.length - 1 - at : at];
      width += (unit.ax / t.font.upem) * t.fs + (t.s.spacing || 0);
      if (width > avail) break;
      count += unit.t.length;
    }
    return count;
  }
  /** How many of the characters of a word fit into `avail` points. */
  countFitting(t, characters, avail) {
    const fits = count => this.widthOf(t, characters.slice(0, count).join('')) <= avail;
    // The estimate is only wrong by a letter or two, where letters look different at the end of a line.
    let units = this.estimateFit(t, avail);
    let count = 0;
    while (count < characters.length && units >= characters[count].length)
      units -= characters[count++].length;
    while (count > 0 && !fits(count)) count--;
    while (count < characters.length && fits(count + 1)) count++;
    return count;
  }
  /** Splits a word between two characters: [the first `count` ones, the rest]. characters: all of them. */
  splitToken(t, characters, count) {
    const partOf = part => {
      const token = { ...t, text: part.join(''), characters: part, brk: true };
      this.finish(token, false);
      return token;
    };
    const first = partOf(characters.slice(0, count));
    const rest = partOf(characters.slice(count));
    return [first, { ...rest, at: (t.at || 0) + first.text.length, brk: t.brk, goesOn: false }];
  }
  // greedy line breaking. widthAt(lineIndex) -> available width. tabs: [{pos, align}] measured from start edge
  breakLines(tokens, widthAt, tabs, startOffset) {
    const lines = [];
    const q = tokens.slice();
    let line = [],
      x = 0,
      li = 0,
      lim = 0; // lim: a custom tab stop may sit past the right margin (common in Word headers)
    const push = hard => {
      lines.push({ tokens: line, hard });
      line = [];
      x = 0;
      lim = 0;
      li++;
    };
    for (let i = 0; i < q.length; i++) {
      const t = q[i];
      const W = Math.max(widthAt(li), lim);
      if (t.kind === 'br') {
        line.push(t);
        push(true);
        continue;
      }
      if (t.kind === 'space') {
        line.push(t);
        x += t.w;
        continue;
      }
      if (t.kind === 'tab') {
        const off = startOffset(li);
        const pos = x + off;
        const stop = (tabs || []).filter(k => k.align !== 'bar').find(k => k.pos > pos + 0.5);
        let w;
        if (stop && stop.align !== 'left' && stop.align !== 'start') {
          let fw = 0;
          for (let j = i + 1; j < q.length && q[j].kind !== 'tab' && q[j].kind !== 'br'; j++)
            fw += q[j].w;
          w = stop.pos - pos - (stop.align === 'center' ? fw / 2 : fw);
        } else {
          const p = stop ? stop.pos : (Math.floor(pos / 36 + 1e-6) + 1) * 36;
          w = p - pos;
        }
        const nt = { ...t, w: Math.max(w, 0), leader: stop && stop.leader };
        if (stop && stop.pos - off > W && stop.pos - off < W + 60) {
          lim = stop.pos - off + 0.1;
          line.push(nt);
          x += nt.w;
          continue;
        }
        if (x + nt.w > W + 0.5 && line.length) {
          push(false);
          i--;
          continue;
        }
        line.push(nt);
        x += nt.w;
        continue;
      }
      // unbreakable group
      let j = i,
        gw = 0;
      for (; j < q.length; j++) {
        const u = q[j];
        if (j > i && (u.kind === 'space' || u.kind === 'tab' || u.kind === 'br')) {
          j--;
          break;
        }
        gw += u.w;
        if (u.brk || u.kind === 'img') break;
      }
      if (j >= q.length) j = q.length - 1;
      if (x + gw <= W + 0.01) {
        for (let k = i; k <= j; k++) line.push(q[k]);
        x += gw;
        i = j;
        continue;
      }
      if (!t.goesOn && line.some(u => u.kind !== 'space')) {
        push(false);
        i--;
        continue;
      }
      // the group alone is wider than the line
      if (t.kind === 'img') {
        const sc = Math.min(1, W / t.w);
        line.push({ ...t, w: t.w * sc, img: { ...t.img, w: t.img.w * sc, h: t.img.h * sc } });
        x += t.w * sc;
        continue;
      }
      if (t.w <= W - x) {
        line.push(t);
        x += t.w;
        continue;
      }
      const characters = t.characters || graphemes(t.text);
      const count = this.countFitting(t, characters, W - x);
      if (!count && t.goesOn && line.length) {
        push(false);
        i--;
        continue;
      }
      // A line takes at least one character, also when it is too narrow for any.
      const [first, rest] = this.splitToken(t, characters, Math.max(1, count));
      line.push(first);
      if (rest.text) {
        q.splice(i, 1, first, rest);
        push(false);
      } else x += first.w;
    }
    if (line.length || !lines.length) lines.push({ tokens: line, hard: true });
    return lines;
  }
  // UAX#9 L1 + L2 on tokens (every token has one level)
  reorder(tokens, rtl) {
    const base = rtl ? 1 : 0;
    const lv = tokens.map(t => t.level);
    for (
      let i = tokens.length - 1;
      i >= 0 && (tokens[i].kind === 'space' || tokens[i].kind === 'br');
      i--
    )
      lv[i] = base;
    let ord = tokens.map((_, i) => i);
    const max = Math.max(base, ...lv),
      minOdd = Math.min(...lv.filter(l => l & 1), 99);
    for (let L = max; L >= minOdd; L--) {
      for (let i = 0; i < ord.length;) {
        if (lv[ord[i]] < L) {
          i++;
          continue;
        }
        let j = i;
        while (j < ord.length && lv[ord[j]] >= L) j++;
        ord = [...ord.slice(0, i), ...ord.slice(i, j).reverse(), ...ord.slice(j)];
        i = j;
      }
    }
    return ord.map(i => tokens[i]);
  }
}
