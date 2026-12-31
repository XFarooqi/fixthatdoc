// Presentations in which a text or a number once got lost or changed. samples/slides.py makes them, and checks/slides.py knows
// what PowerPoint shows for them.
const EXPECTED = {
  lists: { silent: true },
  texts: { notes: [/^1 formula was written in one line/, /shows what was saved: 05\/06\/2026/] },
  tables: { never: [/table|line|colour/i] },
  table_style: { silent: true },
  layouts: { silent: true },
  covered: { notes: [/^1 hidden object with text was left out/] },
  covered_strict: { notes: [/^1 hidden object with text was left out/] },
  pointed: { silent: true },
  turned: { silent: true },
  diagrams: { notes: [/^1 diagram \(SmartArt\) could not be drawn/] },
  left_out: {
    notes: [
      /^1 hidden slide was left out/,
      /Speaker notes on 1 slide/,
      /^1 chart/,
      /rare kind \(cloud\)/,
    ],
  },
};

export default [
  ...Object.entries(EXPECTED).map(([name, expected]) => ({
    name,
    tool: 'powerpoint-to-pdf',
    files: [`slides/${name}.pptx`],
    ...expected,
  })),
  {
    name: 'hidden slides on request',
    tool: 'powerpoint-to-pdf',
    files: ['slides/left_out.pptx'],
    options: { hidden: true },
    never: [/hidden slide/],
  },
];
