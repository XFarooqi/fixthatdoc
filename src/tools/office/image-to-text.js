'use strict';
// Reads the text in photos, screenshots and scans and saves it as TXT or as a Word file.
const DC = window.DC;
const O = DC.office;

const UNRELIABLE = 'partly a poor result, not reliable';

async function readFile(reader, file, options, ctx) {
  ctx.progress(0.03, 'Opening the file…');
  if (file.kind !== 'pdf') return O.readPicturePages(reader, file, ctx);
  const view = await DC.pdf.view(await DC.pdf.open(file, ctx), { own: true });
  try {
    const indexes = O.chosenPages(options.pages, view.numPages);
    return await O.readPdfPages(reader, view, indexes, ctx);
  } finally {
    DC.pdf.close(view);
  }
}

async function resultFile({ E }, format, { name, text, note }) {
  if (format === 'txt') return O.out(`${name}.txt`, text, 'txt', note);
  const bytes = await E.toDocx(await O.docx(), E.readText(text), { toPng: O.toPng });
  return O.out(`${name}.docx`, bytes, 'docx', note);
}

/** The texts of all files as one, each below the name of its file. */
const joined = found => ({
  name: 'text',
  text: found.map(({ file, text }) => `${file.name}\n\n${text}`).join('\n\n'),
  note: found.some(({ note }) => note) ? UNRELIABLE : '',
});

DC.tool({
  id: 'image-to-text',
  name: 'Image to text',
  icon: 'text-search',
  desc: 'Read the text in photos, screenshots and scans',
  keywords: 'ocr pdf recognise recognize extract copy photo screenshot arabic urdu',
  action: 'Get text',
  long: 'For printed text in pictures and scanned PDF files. Handwriting is not supported.',
  accept: ['image', 'pdf'],
  options: [
    ...O.ocrOptions,
    {
      id: 'format',
      type: 'seg',
      label: 'Save as',
      def: 'txt',
      choices: [
        ['txt', 'TXT'],
        ['docx', 'Word'],
      ],
    },
    {
      id: 'join',
      type: 'check',
      label: 'Put the text of all files into one file',
      def: false,
      show: (_, files) => files.length > 1,
    },
  ],
  view: O.languagePicker,
  async run(files, options, ctx) {
    const reader = await O.startOcr(options, ctx);
    const found = [];
    const lists = []; // of numbers to check, see O.ocrNotes
    try {
      await O.each(files, ctx, async (file, part, many) => {
        const results = await readFile(reader, file, options, part);
        if (!results.some(({ words }) => words.length)) {
          if (!many) throw O.noTextIn(file);
          ctx.note(`"${file.name}": no text was found, so there is no result for it.`);
          return [];
        }
        const told = { ...options, hasText: true };
        const { bad, extra } = O.ocrNotes(part, file, told, results, many);
        found.push({ file, name: file.stem, text: O.textOfPages(results), note: bad });
        if (extra) lists.push(extra);
        return [];
      });
      if (!found.length)
        throw new DC.UserError(
          'No text was found in these files. Check the language, and that they are sharp and show printed text.',
        );
      const texts = options.join && files.length > 1 ? [joined(found)] : found;
      const results = [];
      for (const text of texts) results.push(await resultFile(reader, options.format, text));
      return [...results, ...lists];
    } finally {
      reader.close();
    }
  },
});
