// HarfBuzz, compiled to WebAssembly: chooses and places the glyphs of a text, and makes fonts smaller. Its functions are called
// directly. The glue code that comes with it wants to load files, and a page that was opened from a disk cannot do that.

/** Values from hb-common.h, hb-buffer.h, hb-blob.h and hb-subset.h. */
const LEFT_TO_RIGHT = 4;
const RIGHT_TO_LEFT = 5;
const CLUSTER_PER_CHARACTER = 1;
const READ_ONLY = 1;
const WRITABLE = 2;
const TABLES_TO_DROP = 3;
const NO_HINTING = 0x1;
const RETAIN_GIDS = 0x2;
const NOTDEF_OUTLINE = 0x40;
const NO_LAYOUT_CLOSURE = 0x200;

/** A PDF chooses glyphs by their number, so it needs no tables for letters, names and layout. */
const NOT_FOR_PDF =
  'GSUB GPOS GDEF BASE kern cmap name STAT DSIG post meta gasp hdmx VDMX LTSH FFTM'.split(' ');

/** Four letters as the number that HarfBuzz knows them by. */
const tagOf = name => [...name].reduce((tag, letter) => tag * 256 + letter.charCodeAt(0), 0);

const PAGE = 65536;
/** Growing is slow, so the memory grows by at least so many pages at once. */
const LEAST_GROWTH = 64;

/** The memory of a module. Any call can make it grow, and then all older views of it are empty. So every access makes a new one. */
class Memory {
  constructor(module) {
    this.module = module;
  }

  view(Type) {
    return new Type(this.module.memory.buffer);
  }

  /** The address of so many free bytes. */
  take(size) {
    const address = this.module.malloc(size);
    if (!address) throw new Error('There is not enough memory for the fonts');
    return address;
  }

  /** The address of a copy of a typed array. */
  copy(values) {
    const address = this.take(Math.max(values.byteLength, 1));
    const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
    this.view(Uint8Array).set(bytes, address);
    return address;
  }

  /** What the module calls when its memory is full. Returns whether there is more now. */
  grow(size) {
    const { memory } = this.module;
    const missing = Math.ceil(((size >>> 0) - memory.buffer.byteLength) / PAGE);
    try {
      if (missing > 0) memory.grow(Math.max(missing, LEAST_GROWTH));
      return 1;
    } catch {
      return 0;
    }
  }
}

/** Resolves with { HBFont }, the class for fonts that can shape text. */
export async function initShaper(wasmBytes) {
  const nothing = () => 0;
  const { instance } = await WebAssembly.instantiate(wasmBytes, {
    env: {
      _emscripten_runtime_keepalive_clear: nothing,
      _setitimer_js: nothing,
      _abort_js() {
        throw new Error('HarfBuzz gave up');
      },
      emscripten_resize_heap: size => memory.grow(size),
    },
    wasi_snapshot_preview1: { proc_exit: nothing },
  });
  const hb = instance.exports;
  const memory = new Memory(hb);
  hb.__wasm_call_ctors();
  const buffer = hb.hb_buffer_create();
  const languages = new Map();

  function languageOf(name) {
    if (!languages.has(name)) {
      const address = memory.copy(new TextEncoder().encode(name));
      languages.set(name, hb.hb_language_from_string(address, name.length));
      hb.free(address);
    }
    return languages.get(name);
  }

  class HBFont {
    /** bytes: the file. variations: the place on the axes of a variable font, such as { wght: 700 }. It is never given back. */
    constructor(bytes, variations) {
      const blob = hb.hb_blob_create(memory.copy(bytes), bytes.length, READ_ONLY, 0, 0);
      const face = hb.hb_face_create(blob, 0);
      this.font = hb.hb_font_create(face);
      this.upem = hb.hb_face_get_upem(face);
      if (variations) this.vary(variations);
      this.readHeights();
      this.coverage = this.lettersOf(face);
    }

    vary(variations) {
      const axes = Object.entries(variations);
      const pairs = new DataView(new ArrayBuffer(axes.length * 8));
      axes.forEach(([axis, value], index) => {
        pairs.setUint32(index * 8, tagOf(axis), true);
        pairs.setFloat32(index * 8 + 4, value, true);
      });
      const address = memory.copy(pairs);
      hb.hb_font_set_variations(this.font, address, axes.length);
      hb.free(address);
    }

    readHeights() {
      const address = memory.take(64); // hb_font_extents_t has twelve numbers
      hb.hb_font_get_h_extents(this.font, address);
      const numbers = memory.view(Int32Array).subarray(address / 4);
      [this.ascent, this.descent, this.lineGap] = numbers;
      hb.free(address);
    }

    /** The code points for which the font has a glyph. */
    lettersOf(face) {
      const set = hb.hb_set_create();
      hb.hb_face_collect_unicodes(face, set);
      const count = hb.hb_set_get_population(set);
      const address = memory.take(count * 4 + 4);
      hb.hb_set_next_many(set, -1, address, count);
      const letters = new Set(memory.view(Uint32Array).subarray(address / 4, address / 4 + count));
      hb.free(address);
      hb.hb_set_destroy(set);
      return letters;
    }

    has(codePoint) {
      return this.coverage.has(codePoint);
    }

    advance(glyph) {
      return hb.hb_font_get_glyph_h_advance(this.font, glyph);
    }

    /**
     * The glyphs of a text from left to right, also when it is read from the right, in units of the font: [{ g: the glyph, cl: where
     * its letters begin in the text, ax: its width, dx, dy: how far it stands from its place }].
     */
    shape(text, isRtl, script, language) {
      hb.hb_buffer_clear_contents(buffer);
      const units = Uint16Array.from({ length: text.length }, (_, at) => text.charCodeAt(at));
      const address = memory.copy(units);
      hb.hb_buffer_add_utf16(buffer, address, units.length, 0, units.length);
      hb.free(address);
      hb.hb_buffer_set_cluster_level(buffer, CLUSTER_PER_CHARACTER);
      hb.hb_buffer_set_direction(buffer, isRtl ? RIGHT_TO_LEFT : LEFT_TO_RIGHT);
      if (script) hb.hb_buffer_set_script(buffer, tagOf(script));
      if (language) hb.hb_buffer_set_language(buffer, languageOf(language));
      hb.hb_buffer_guess_segment_properties(buffer);
      hb.hb_shape(this.font, buffer, 0, 0);

      const count = hb.hb_buffer_get_length(buffer);
      // HarfBuzz keeps quiet when its memory is full. The text must not disappear without a word.
      if (!count && text) throw new Error('There is not enough memory for the text');
      const infos = hb.hb_buffer_get_glyph_infos(buffer, 0) / 4;
      const positions = hb.hb_buffer_get_glyph_positions(buffer, 0) / 4;
      const info = memory.view(Uint32Array);
      const position = memory.view(Int32Array);
      const glyphs = new Array(count);
      // Both lists have five numbers for each glyph.
      for (let at = 0; at < count; at++)
        glyphs[at] = {
          g: info[infos + at * 5],
          cl: info[infos + at * 5 + 2],
          ax: position[positions + at * 5],
          dx: position[positions + at * 5 + 2],
          dy: position[positions + at * 5 + 3],
        };
      return glyphs;
    }
  }
  return { HBFont };
}

/** Resolves with a function that makes fonts smaller. */
export async function initSubsetter(wasmBytes) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const hb = instance.exports;
  const memory = new Memory(hb);
  hb._initialize();

  /** What the font needs to become smaller. */
  function describe(input, face, glyphs, pin) {
    const wanted = hb.hb_subset_input_glyph_set(input);
    for (const glyph of glyphs) hb.hb_set_add(wanted, glyph);
    const flags = NOTDEF_OUTLINE | RETAIN_GIDS | NO_LAYOUT_CLOSURE | NO_HINTING;
    hb.hb_subset_input_set_flags(input, flags);
    const dropped = hb.hb_subset_input_set(input, TABLES_TO_DROP);
    for (const table of NOT_FOR_PDF) hb.hb_set_add(dropped, tagOf(table));
    if (!pin) hb.hb_subset_input_pin_all_axes_to_default(input, face);
    for (const [axis, value] of Object.entries(pin ?? {}))
      hb.hb_subset_input_pin_axis_location(input, face, tagOf(axis), value);
  }

  function contentOf(face) {
    const blob = hb.hb_face_reference_blob(face);
    const length = memory.take(4);
    const start = hb.hb_blob_get_data(blob, length);
    const end = start + memory.view(Uint32Array)[length / 4];
    const content = memory.view(Uint8Array).slice(start, end);
    hb.free(length);
    hb.hb_blob_destroy(blob);
    return content;
  }

  /**
   * A font file with nothing but these glyphs, which keep their numbers. pin: the place on the axes of a variable font, such as
   * { wght: 700 }.
   */
  return function subset(bytes, { glyphs, pin }) {
    const file = memory.copy(bytes);
    const blob = hb.hb_blob_create(file, bytes.length, WRITABLE, 0, 0);
    const face = hb.hb_face_create(blob, 0);
    const input = hb.hb_subset_input_create_or_fail();
    let smaller = 0;
    try {
      if (input) describe(input, face, glyphs, pin);
      smaller = input && hb.hb_subset_or_fail(face, input);
      if (!smaller) throw new Error('HarfBuzz could not make the font smaller');
      return contentOf(smaller);
    } finally {
      if (smaller) hb.hb_face_destroy(smaller);
      if (input) hb.hb_subset_input_destroy(input);
      hb.hb_face_destroy(face);
      hb.hb_blob_destroy(blob);
      hb.free(file);
    }
  };
}
