'use strict';
// The last step of every tool that makes a PDF from a document, and the options for its pages.
const DC = window.DC;
const O = (DC.office ||= {});

const POINTS_PER_MM = 72 / 25.4;
const STANDARD_MARGIN = 20; // mm
const LISTED = 20;

/** Width and height in points. */
O.PAPER = {
  a4: { w: 595.3, h: 841.9 },
  letter: { w: 612, h: 792 },
  legal: { w: 612, h: 1008 },
  a3: { w: 841.9, h: 1190.6 },
};

O.paper = () => ({
  id: 'paper',
  type: 'select',
  label: 'Paper',
  def: 'a4',
  choices: [
    ['a4', 'A4'],
    ['letter', 'Letter'],
    ['legal', 'Legal'],
    ['a3', 'A3'],
  ],
});

/** The options for pages that a document does not bring along. */
O.pageOptions = () => [
  O.paper(),
  {
    id: 'orient',
    type: 'seg',
    label: 'Direction',
    def: 'portrait',
    more: true,
    choices: [
      ['portrait', 'Portrait'],
      ['landscape', 'Landscape'],
    ],
  },
  {
    id: 'margin',
    type: 'number',
    label: 'Margin (mm)',
    def: STANDARD_MARGIN,
    more: true,
    min: 0,
    max: 60,
    step: 1,
  },
];

/** The page that the user has chosen with these options. */
O.pageFrom = ({ paper, orient, margin = STANDARD_MARGIN }) => {
  const { w, h } = O.PAPER[paper] ?? O.PAPER.a4;
  const edge = margin * POINTS_PER_MM;
  const size = orient === 'landscape' ? { w: h, h: w } : { w, h };
  return { ...size, mt: edge, mr: edge, mb: edge, ml: edge };
};

O.urduLetters = () => ({
  id: 'urdu',
  type: 'select',
  label: 'Urdu letters',
  def: 'auto',
  more: true,
  choices: [
    ['auto', 'As in the document'],
    ['nastaliq', 'Nastaliq for all Urdu text'],
  ],
});

function tellAboutLetters(ctx, file, missing, many) {
  const letters = missing.filter(
    letter => /\S/.test(letter) && !/\p{M}|\p{Cf}|\p{Cc}/u.test(letter),
  );
  if (!letters.length) return;
  const rest = letters.length - LISTED;
  const list = letters.slice(0, LISTED).join(' ') + (rest > 0 ? ` and ${rest} more` : '');
  O.note(
    ctx,
    file,
    `No built-in font has these characters, so they were drawn with a font of this device as small pictures: ${list}. Check that they look right.`,
    many,
  );
}

/** Makes the PDF file from a model, with the notes about it. urdu: the choice of O.urduLetters. result: see O.notes. */
O.toPdf = async (model, file, ctx, { urdu } = {}, result = {}) => {
  await O.step(ctx, 0.4, 'Building the pages…');
  const { E, subset } = await DC.text.env();
  const PDFLib = await DC.pdf.lib();
  const rasterFallback = O.drawnByDevice;
  const shaper = await DC.text.shaper({ rasterFallback, urduNastaliq: urdu === 'nastaliq' });
  const tools = { subset, PDFLib, toPng: O.toPng, pause: ctx.tick };
  const pdf = await O.guard(file, () => E.docToPdf(model, tools, { shaper }));
  O.notes(ctx, file, [...model.warnings, ...pdf.warnings], { to: 'pdf', ...result });
  tellAboutLetters(ctx, file, pdf.missing, result.many);
  return O.out(`${file.stem}.pdf`, pdf.bytes, 'pdf', DC.plural(pdf.pages, 'page'));
};
