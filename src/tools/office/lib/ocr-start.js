'use strict';
// The options that both text recognition tools share, and the start of the recogniser. Everything runs on this device.
const DC = window.DC;
const O = (DC.office ||= {});
const UserError = DC.UserError;

/** The languages of this app, and the names of their files in it. */
const BUILT_IN = { eng: 'ocr-eng', ara: 'ocr-ara', urd: 'ocr-urd' };

O.ocrOptions = [
  {
    id: 'lang',
    type: 'select',
    label: 'Language of the text',
    def: 'eng',
    choices: [
      ['eng', 'English'],
      ['ara', 'Arabic'],
      ['ara+eng', 'Arabic and English'],
      ['urd', 'Urdu (Naskh letters only)'],
      ['urd+eng', 'Urdu (Naskh) and English'],
      ['own', 'Another language, from your own file'],
    ],
  },
  {
    id: 'pages',
    type: 'text',
    label: 'Pages',
    def: '',
    placeholder: 'all, or 1-3, 5',
    optional: true,
    help: 'For PDF files. Leave empty for all pages.',
  },
];

const isGzip = data => data[0] === 0x1f && data[1] === 0x8b;

async function unpacked(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function builtInLanguage(code) {
  if (!BUILT_IN[code]) throw new UserError(`There is no built-in language "${code}".`);
  return { code, data: await DC.libBytes(BUILT_IN[code]) };
}

/** A language file of the user, which can be packed. */
async function ownLanguage({ name, data }) {
  const code = name.replace(/\.traineddata.*$/i, '').replace(/\W+/g, '_') || 'own';
  return { code, data: isGzip(data) ? await unpacked(data) : data };
}

async function startReader(E, { lang, trained }) {
  const [js, wasm, eng] = await Promise.all([
    DC.libBytes('tesseract'),
    DC.libBytes('tesseract-wasm'),
    lang === 'eng' ? null : DC.libBytes(BUILT_IN.eng),
  ]);
  if (lang !== 'own') {
    const langs = await Promise.all(lang.split('+').map(builtInLanguage));
    try {
      return await E.createChecked({ js, wasm, langs, eng });
    } catch (error) {
      throw new UserError('Text recognition could not start in this browser: ' + error.message);
    }
  }
  try {
    return await E.createChecked({ js, wasm, langs: [await ownLanguage(trained)], eng });
  } catch {
    throw new UserError(
      `"${trained.name}" is not a language file that works here. Use a .traineddata file for Tesseract 4 or 5, for example from tessdata_fast.`,
    );
  }
}

/** Starts the recogniser for the chosen language: { E, ocr, close }. Stop ends it at once. */
O.startOcr = async ({ lang = 'eng', trained }, ctx) => {
  DC.checkCanvas();
  if (lang === 'own' && !trained?.data)
    throw new UserError('Choose a language file (.traineddata) first.');
  ctx.progress(0.02, 'Starting text recognition…');
  await ctx.tick();
  const E = await O.engine();
  const ocr = await startReader(E, { lang, trained });
  const stop = () => ocr.close(new DC.Cancelled());
  if (ctx.signal?.aborted) stop();
  ctx.signal?.addEventListener('abort', stop, { once: true });
  return {
    E,
    ocr,
    close() {
      ctx.signal?.removeEventListener('abort', stop);
      ocr.close();
    },
  };
};
