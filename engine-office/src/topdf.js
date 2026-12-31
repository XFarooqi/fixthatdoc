// From a document to a PDF: loads the fonts, lays out the pages and writes them.
import { emitPdf } from './emit.js';
import { layOutPages, walkRuns } from './layout.js';
import { familyOf } from './text.js';
import { Warn } from './warn.js';
import { hasRTL } from './writing.js';

/** Fonts whose stand-in has letters of exactly the same width. Any other font changes the look and the line breaks. */
const SAME_WIDTHS =
  /^(arial|helvetica|helvetica neue|liberation sans|arimo|calibri|carlito|times|times new roman|liberation serif|tinos|courier|courier new|liberation mono|cousine|noto naskh arabic|noto nastaliq urdu)$/i;
const ARABIC_FONTS = /^noto n/i;
/** Fonts with signs instead of letters. The readers replace their signs. */
const SIGN_FONTS =
  /^(symbol|wingdings|webdings|zapf dingbats|ms gothic|segoe ui symbol|opensymbol)/i;
const STAND_INS = { arial: 'Arimo', serif: 'Tinos', mono: 'Cousine', sans: 'Carlito' };

/** The page gets a chance to react this often, in milliseconds. */
const INTERVAL = 100;

/** Notes the fonts of the document that another one stands in for. */
function noteReplacedFonts(runs, warnings) {
  const seen = new Set();
  for (const { x: text, font, csFont } of runs) {
    if (!text || !/\p{L}/u.test(text)) continue;
    const isArabic = hasRTL(text);
    const name = ((isArabic && csFont) || font || '').trim();
    if (!name || SIGN_FONTS.test(name)) continue;
    const code = isArabic ? 'arabicfonts' : 'fonts';
    if (seen.has(code + name)) continue;
    seen.add(code + name);
    if (isArabic && !ARABIC_FONTS.test(name)) warnings.add(code, 1, name);
    if (!isArabic && !SAME_WIDTHS.test(name))
      warnings.add(code, 1, `${name} (${STAND_INS[familyOf(name)]})`);
  }
}

/** All runs of the document, with those in boxes on slides and in headers and footers. */
function* allRuns({ sections }) {
  for (const { blocks, shapes, header, footer } of sections) {
    yield* walkRuns(blocks);
    for (const shape of shapes ?? []) yield* walkRuns(shape.blocks);
    for (const heads of [header, footer])
      for (const head of Object.values(heads ?? {})) yield* walkRuns(head);
  }
}

/** Loads the fonts that the runs need. */
async function loadFonts(engine, runs) {
  const looks = new Map(
    runs.map(run => [`${run.font}|${run.csFont}|${Boolean(run.b)}|${Boolean(run.i)}`, run]),
  );
  const text = runs.flatMap(run => run.x || []).join(' ');
  await engine.prepare([...looks.values()], text);
}

/** Layout and writing ask for a pause after every paragraph. A real one is only needed now and then. */
function nowAndThen(pause) {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < INTERVAL) return;
    await pause();
    last = performance.now();
  };
}

/**
 * Resolves with { bytes, pages: their number, warnings, missing: characters that no font has }.
 * env: { PDFLib, subset, toPng, pause: lets the page react, and rejects when the user presses Stop }. shaper: a TextEngine.
 */
export async function docToPdf(doc, env, { shaper }) {
  const { PDFLib, subset, toPng } = env;
  const pause = nowAndThen(env.pause ?? (async () => {}));
  const runs = [...allRuns(doc)];
  const warnings = new Warn();
  noteReplacedFonts(runs, warnings);
  await loadFonts(shaper, runs);

  const { pages, warnings: ofLayout } = await layOutPages(doc, shaper, { pause });
  const { pdf, warnings: ofWriting } = await emitPdf(PDFLib, pages, doc.meta ?? {}, {
    subset,
    toPng,
    pause,
  });
  const bytes = await pdf.save({ useObjectStreams: true });
  return {
    bytes,
    pages: pages.length,
    warnings: warnings.take(ofLayout.list()).take(ofWriting.list()).list(),
    missing: [...shaper.missing],
  };
}
