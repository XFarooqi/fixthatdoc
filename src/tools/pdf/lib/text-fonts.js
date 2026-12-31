'use strict';
// Fonts for text on PDF pages, and the engine that finds the right letter shapes for Latin, Arabic and Urdu.
const DC = window.DC;
const T = (DC.text ||= {});

/** Which library holds a font file. */
const PACK = {
  'Arimo-VF': 'fonts-arial',
  'Arimo-Italic-VF': 'fonts-arial',
  'Carlito-Regular': 'fonts-calibri',
  'Carlito-Bold': 'fonts-calibri',
  'Carlito-Italic': 'fonts-calibri',
  'Carlito-BoldItalic': 'fonts-calibri',
  'Tinos-Regular': 'fonts-times',
  'Tinos-Bold': 'fonts-times',
  'Tinos-Italic': 'fonts-times',
  'Tinos-BoldItalic': 'fonts-times',
  'Cousine-Regular': 'fonts-courier',
  'Cousine-Bold': 'fonts-courier',
  NotoNaskhArabic: 'fonts-arabic',
  NotoNastaliqUrdu: 'fonts-nastaliq',
  Symbols: 'fonts-symbols',
};
const MOST_SHAPED_WORDS = 40000;

const fontFiles = new Map();

/** A pack begins with the length of its table of contents: { name: [offset, length] }. The files follow it. */
function unpack(pack) {
  const contentsLength = new DataView(pack.buffer, pack.byteOffset).getUint32(0, true);
  const start = 4 + contentsLength;
  const contents = JSON.parse(new TextDecoder().decode(pack.subarray(4, start)));
  for (const [name, [offset, length]] of Object.entries(contents))
    fontFiles.set(name, pack.subarray(start + offset, start + offset + length));
}

/** The bytes of a font file. */
T.fontFile = async name => {
  if (!fontFiles.has(name)) unpack(await DC.libBytes(PACK[name]));
  return fontFiles.get(name);
};

async function startEngine() {
  await DC.script('office-engine');
  const E = window.OfficeEngine;
  const [shaper, subsetter] = await Promise.all([
    DC.libBytes('harfbuzz'),
    DC.libBytes('harfbuzz-subset'),
  ]);
  const { HBFont } = await E.initShaper(shaper);
  const subset = await E.initSubsetter(subsetter);
  return { E, HBFont, subset, fonts: {}, shapedWords: new Map() };
}

let starting = null;

/** The engine, started once: { E, HBFont, subset, fonts, shapedWords }. */
T.env = () => {
  starting ??= startEngine().catch(error => {
    starting = null; // so that the next run can try again
    throw error;
  });
  return starting;
};

/**
 * A TextEngine with its own list of missing characters. All of them share the loaded fonts, because each loaded font takes
 * memory for good, and the shaped words, because they save time.
 */
T.shaper = async options => {
  const { E, HBFont, fonts, shapedWords } = await T.env();
  const engine = new E.TextEngine(HBFont, T.fontFile, options);
  if (shapedWords.size > MOST_SHAPED_WORDS) shapedWords.clear();
  engine.fonts = fonts;
  engine.cache = shapedWords;
  return engine;
};
