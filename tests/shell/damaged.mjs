// Every tool with every kind of file that it takes, first intact and then damaged. Whatever is wrong with
// a file, a tool has to end in time, with a result or with a message that was written for the user.
//   node tests/shell/damaged.mjs <browser> <app.html> - - [PDF files | pictures | documents]
//   SEED=500 ROUNDS=30 node tests/shell/damaged.mjs …     other damage, and more of it for each tool
// The damage is made up from a seed. A fault is reported with the seed that repeats it.
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { damaged } from '../lib/damage.mjs';
import { formPdf, pdf, png } from '../lib/samples.mjs';

const LONGEST = 30000; // milliseconds for one file
const FIRST_SEED = Number(process.env.SEED || 1);
const ROUNDS = Number(process.env.ROUNDS || 4);

const TEXT =
  '# Travel costs\n\nThe **train** was late.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
const PAGE =
  '<h1>Opening hours</h1><p>Every <b>day</b> from 9 to 5.</p><ul><li>Lahore</li></ul>' +
  '<table><tr><th>Name</th><th>Amount</th></tr><tr><td>Rent</td><td>1200</td></tr></table>';
const DRAWING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><style>.a{fill:#c33}</style>' +
  '<rect class="a" width="50" height="40"/><text x="5" y="55">Hello</text></svg>';
const onWhite = color => (x, y) => (x > 30 && x < 90 && y > 20 && y < 70 ? color : [255, 255, 255]);

const WRITTEN = {
  'report.pdf': pdf('This is the first page', 'Second page'),
  'form.pdf': formPdf('Full name'),
  'blue.png': png(120, 90, onWhite([40, 90, 160])),
  'red.png': png(120, 90, onWhite([190, 40, 40])),
  'drawing.svg': Buffer.from(DRAWING),
  'page.html': Buffer.from(PAGE),
  'costs.md': Buffer.from(TEXT),
  'costs.txt': Buffer.from(TEXT),
  'table.csv': Buffer.from('Name,Amount\nRent,1200\nPhone,45.5\n'),
  'table.json': Buffer.from('[{"name":"Rent","amount":1200},{"name":"Phone","amount":45.5}]'),
};
/** Samples that the app makes itself: [tool, its files, options] */
const CONVERTED = {
  'costs.docx': ['text-to-word', ['costs.md']],
  'table.xlsx': ['csv-to-excel', ['table.csv']],
  'report.pptx': ['pdf-to-powerpoint', ['report.pdf']],
  'photo.jpeg': ['convert-image', ['blue.png'], { to: 'jpeg' }],
  'photo.webp': ['convert-image', ['blue.png'], { to: 'webp' }],
  'photo.gif': ['convert-image', ['blue.png'], { to: 'gif' }],
  'photo.bmp': ['convert-image', ['blue.png'], { to: 'bmp' }],
  'photo.tiff': ['convert-image', ['blue.png'], { to: 'tiff' }],
  'photo.ico': ['convert-image', ['blue.png'], { to: 'ico' }],
  'moving.gif': ['gif-maker', ['blue.png', 'red.png']],
  'album.pdf': ['image-to-pdf', ['blue.png']],
  'limited.pdf': ['protect-pdf', ['report.pdf'], { limits: true, print: 'none' }],
  'scan.png': ['pdf-to-image', ['report.pdf'], { format: 'png', dpi: 100 }],
};
/** Tools that can do nothing with the usual sample of a kind. */
const ONLY_WITH = {
  'extract-images': ['album.pdf'],
  'fill-form': ['form.pdf'],
  'unlock-pdf': ['limited.pdf'],
  'split-gif': ['moving.gif'],
  'image-to-text': ['scan.png'],
  'ocr-pdf': ['scan.png'],
};
const SPECIAL = [...Object.values(ONLY_WITH).flat(), 'red.png'];
const NEEDS_TWO = ['merge-pdf', 'compare-pdf', 'collage', 'gif-maker', 'id-card-merge'];

const PLACE = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
/** What the user has to say before these tools can start. */
const OPTIONS = {
  'split-pdf': { ranges: '1' },
  'extract-pages': { pages: '1' },
  'remove-pages': { pages: '1' },
  'crop-pdf': { mode: 'auto' },
  'redact-pdf': { find: 'page' },
  'protect-pdf': { password: 'secret', again: 'secret' },
  'pdf-metadata': { title: 'Report' },
  'edit-pdf': { items: [{ type: 'rect', page: 0, ...PLACE }] },
  'sign-pdf': { items: [{ type: 'text', page: 0, text: 'Amira', ...PLACE }] },
  'fill-form': { values: { name: 'Amira' } },
  'crop-image': { rect: PLACE },
  'blur-image': { rects: [{ file: 0, ...PLACE }] },
  'photo-editor': { filter: 'gray' },
};

/** Runs in the page. Returns the first result as { base64 }, or { error, isForUser, stack }. */
async function runInPage({ tool, files, options }) {
  try {
    const sources = [];
    for (const { name, base64 } of files) {
      const bytes = Uint8Array.from(atob(base64), letter => letter.charCodeAt(0));
      sources.push(await DC.Src.from(new File([bytes], name)));
    }
    const [{ blob }] = await DC.run(tool, sources, options, DC.makeCtx());
    const reader = new FileReader();
    const read = new Promise(done => (reader.onload = done));
    reader.readAsDataURL(blob);
    await read;
    return { base64: reader.result.split(',')[1] };
  } catch (error) {
    return { error: error.message, isForUser: error instanceof DC.UserError, stack: error.stack };
  }
}

/** Uses a tool with files: { name: Buffer } */
async function use(page, tool, files, options = OPTIONS[tool]) {
  const list = Object.entries(files).map(([name, data]) => ({
    name,
    base64: data.toString('base64'),
  }));
  let timer;
  const tooLate = new Promise(done => {
    timer = setTimeout(done, LONGEST, { error: 'no end after ' + LONGEST / 1000 + ' seconds' });
  });
  const job = page.evaluate(runInPage, { tool, files: list, options: options || {} });
  const result = await Promise.race([job, tooLate]);
  clearTimeout(timer);
  return result;
}

const kindOf = name => name.split('.').pop();

async function makeSamples(page) {
  const samples = { ...WRITTEN };
  for (const [name, [tool, from, options]] of Object.entries(CONVERTED)) {
    const files = Object.fromEntries(from.map(source => [source, samples[source]]));
    const { base64, error } = await use(page, tool, files, options);
    assert.equal(error, undefined, name);
    samples[name] = Buffer.from(base64, 'base64');
  }
  return samples;
}

/** The tools of a group, each with the names of the samples it takes: [{ tool, names }] */
async function toolsOf(page, group) {
  const tools = await page.evaluate(() =>
    [...DC.tools.values()].map(({ id, accept }) => ({ id, kinds: DC.expand([accept].flat()) })),
  );
  const all = [...Object.keys(WRITTEN), ...Object.keys(CONVERTED)];
  const usual = all.filter(name => !SPECIAL.includes(name));
  const groupOf = kinds => {
    if (kinds.includes('pdf')) return 'PDF files';
    return kinds.includes('png') ? 'pictures' : 'documents';
  };
  return tools
    .filter(({ kinds }) => groupOf(kinds) === group)
    .map(({ id, kinds }) => ({
      tool: id,
      names: ONLY_WITH[id] || usual.filter(name => kinds.includes(kindOf(name))),
    }));
}

/** The files for a run: the sample, and before it a second one of its kind where a tool needs two. */
const filesFor = (tool, name, data) => ({
  ...(NEEDS_TWO.includes(tool) && { ['first.' + kindOf(name)]: data }),
  [name]: data,
});

suite(check => {
  for (const group of ['PDF files', 'pictures', 'documents']) {
    check('every kind of file is read, intact: ' + group, async ({ page }) => {
      const samples = await makeSamples(page);
      const failed = [];
      for (const { tool, names } of await toolsOf(page, group)) {
        assert.ok(names.length, 'there is no sample for ' + tool);
        for (const name of names) {
          const { error } = await use(page, tool, filesFor(tool, name, samples[name]));
          if (error) failed.push(tool + ' with ' + name + ': ' + error);
        }
      }
      assert.deepEqual(failed, []);
    });

    check('damaged files are used or refused, in time: ' + group, async ({ page, problems }) => {
      const samples = await makeSamples(page);
      const failed = [];
      let seed = FIRST_SEED;
      for (const { tool, names } of await toolsOf(page, group))
        for (let round = 0; round < ROUNDS; round++, seed++) {
          const name = names[seed % names.length];
          const { file, damage } = damaged(samples[name], kindOf(name), seed);
          const files = { ...filesFor(tool, name, samples[name]), [name]: file };
          const { error, isForUser, stack = '' } = await use(page, tool, files);
          if (error && !isForUser)
            failed.push(`seed ${seed}, ${tool} with ${name}, ${damage}: ${error} ${stack}`);
        }
      // Browsers write a line of their own about every picture that they cannot read.
      problems.splice(0, Infinity, ...problems.filter(text => !text.startsWith('console: ')));
      assert.deepEqual(failed, []);
    });
  }
});
