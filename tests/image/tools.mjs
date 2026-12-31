// Results of the picture tools that were wrong once. The tools run without their page, on files made here.
//   node tests/image/tools.mjs <browser> <app.html> "" "" [part of a name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { faxPage } from '../lib/fax.mjs';
import { only, runTool } from '../lib/run-tool.mjs';
import { file, png } from '../lib/samples.mjs';

const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const RED = [255, 0, 0];

/* ---------- samples ---------- */

const text = (name, content, encoding = 'utf8') => file(name, Buffer.from(content, encoding));

/** An SVG whose left half is black and whose right half is white. */
const halves = (width, height) =>
  text(
    'halves.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<rect width="${width}" height="${height}" fill="#fff"/>` +
      `<rect width="${width / 2}" height="${height}" fill="#000"/></svg>`,
  );

const plain = (name, width, height, color = RED) =>
  file(
    name,
    png(width, height, () => color),
  );

/** Every pixel has another colour, so that a file cannot become small. */
const noisy = (name, width, height) => {
  let noise = 1;
  const next = () => (noise = (noise * 16807) % 2147483647) % 256;
  return file(
    name,
    png(width, height, () => [next(), next(), next()]),
  );
};

const word = value => [value & 255, value >> 8];

/** An animated GIF with two colours. Every frame has the colour of its number, black or white. */
function gif(name, width, height, frameCount) {
  const frame = number => [
    ...[0x21, 0xf9, 4, 0, ...word(10), 0, 0],
    ...[0x2c, ...word(0), ...word(0), ...word(width), ...word(height), 0],
    ...onlyColor(number % 2, width * height),
  ];
  const head = [...Buffer.from('GIF89a'), ...word(width), ...word(height), 0x80, 0, 0];
  const frames = Array.from({ length: frameCount }, (_, number) => frame(number));
  return file(name, Buffer.from([...head, ...BLACK, ...WHITE, ...frames.flat(), 0x3b]));
}

/** The data of a frame in one colour: LZW codes for runs that get longer and longer, as an encoder writes them. */
function onlyColor(color, count) {
  const MINIMUM = 2;
  const CLEAR = 1 << MINIMUM;
  const bytes = [];
  let bits = 0;
  let used = 0;
  const write = (code, size) => {
    bits |= code << used;
    used += size;
    for (; used >= 8; used -= 8, bits >>>= 8) bytes.push(bits & 255);
  };
  let left = count;
  let size = 3;
  while (left > 0) {
    write(CLEAR, size);
    size = 3;
    let next = CLEAR + 2;
    for (let length = 1; left > 0 && next < 4095; length++) {
      const run = Math.min(length, left);
      write(run === 1 ? color : CLEAR + run, size);
      left -= run;
      if (length > 1) next++;
      if (next === 1 << size && size < 12) size++;
    }
  }
  write(CLEAR + 1, size);
  write(0, 7);
  const blocks = [];
  for (let at = 0; at < bytes.length; at += 255) {
    const block = bytes.slice(at, at + 255);
    blocks.push(block.length, ...block);
  }
  return [MINIMUM, ...blocks, 0];
}

/* ---------- the checks ---------- */

const sizeOf = ({ width, height }) => width + ' x ' + height;

suite(check => {
  check('SVG: the result has exactly the chosen size and shape', async ({ page }) => {
    const drawing = halves(160, 90);
    for (const fit of ['cover', 'pad', 'stretch']) {
      const options = { w: 300, h: 300, fit, bg: '#ff0000' };
      const result = only(
        await runTool(page, 'resize-image', [drawing], options, [
          [150, 5],
          [140, 150],
          [160, 150],
        ]),
      );
      assert.equal(sizeOf(result), '300 x 300', fit);
      const [top, left, right] = result.colors;
      assert.deepEqual([left, right], [BLACK, WHITE], fit);
      if (fit === 'pad') assert.deepEqual(top, RED);
    }
  });

  check('SVG: a height that was typed is the height of the result', async ({ page }) => {
    const options = { w: null, h: 501 };
    const result = only(await runTool(page, 'resize-image', [halves(100, 200)], options));
    assert.equal(sizeOf(result), '251 x 501');
  });

  check('SVG: a percentage counts once', async ({ page }) => {
    const options = { mode: 'percent', percent: 400 };
    const result = only(await runTool(page, 'resize-image', [halves(1500, 700)], options));
    assert.equal(sizeOf(result), '6000 x 2800');
  });

  check('SVG: a size that no browser can draw is refused with the reason', async ({ page }) => {
    const { error } = await runTool(page, 'resize-image', [halves(100, 100)], { w: 30000 });
    assert.match(error, /30000 x 30000 pixels, which is too large/);
  });

  check('SVG: it is drawn larger, so its edges stay sharp', async ({ page }) => {
    const at = [
      [79, 40],
      [80, 40],
    ];
    const result = only(
      await runTool(page, 'upscale-image', [halves(40, 20)], { factor: 4, sharp: 0 }, at),
    );
    assert.equal(sizeOf(result), '160 x 80');
    assert.deepEqual(result.colors, [BLACK, WHITE]);
    assert.doesNotMatch(result.notes, /no added detail/);
  });

  check('SVG: a small part of it is sharp too', async ({ page }) => {
    const at = [
      [98, 100],
      [101, 100],
    ];
    const options = { w: 200, h: 200, max: 100, format: 'png' };
    const result = only(await runTool(page, 'target-image', [halves(1000, 100)], options, at));
    assert.deepEqual(result.colors, [BLACK, WHITE]);
    assert.doesNotMatch(result.notes, /enlarged/);
  });

  check('a largest and a smallest size may be close to each other', async ({ page }) => {
    const options = { w: 300, h: 300, max: 100, min: 98 };
    const result = only(await runTool(page, 'target-image', [plain('a.png', 60, 60)], options));
    assert.ok(result.size >= 98000 && result.size <= 100000, 'it has ' + result.size + ' bytes');
    const { error } = await runTool(page, 'target-image', [plain('a.png', 60, 60)], {
      ...options,
      min: 100,
    });
    assert.match(error, /must be below the largest/);
  });

  check('a file that is under the limit stays, and the note says why', async ({ page }) => {
    const picture = noisy('a.png', 30, 30);
    const options = { mode: 'size', kb: 50 };
    const result = only(await runTool(page, 'compress-image', [picture], options));
    assert.equal(result.size, picture.buffer.length);
    assert.match(result.notes, /already under 50 KB/);
  });

  check('details that a result cannot hold are named', async ({ page }) => {
    const photo = await page.evaluate(async () => {
      const width = 120;
      const height = 90;
      const data = new Uint8ClampedArray(width * height * 4).map((_, i) => ((i * 7919) % 251) | 0);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      const jpeg = await DC.img.job('codecs.jpeg', [{ data, width, height }, { quality: 95 }]);
      const word = value => [value & 255, value >> 8];
      const long = value => [...word(value & 0xffff), ...word(value >>> 16)];
      const date = [...new TextEncoder().encode('2026:01:02 03:04:05\0')];
      const exif = [
        ...[0x49, 0x49, ...word(42), ...long(8)],
        ...[...word(1), ...word(0x8769), ...word(4), ...long(1), ...long(26), ...long(0)],
        ...[...word(1), ...word(0x9003), ...word(2), ...long(date.length), ...long(44), ...long(0)],
        ...date,
      ];
      const engine = await DC.img.engine();
      return [...engine.jpg.withExif(jpeg, Uint8Array.from(exif), { width, height, dpi: 72 })];
    });
    const files = [file('photo.jpg', Buffer.from(photo))];
    const gone = /date and camera details .* are not stored in WebP/;
    const webp = only(await runTool(page, 'compress-image', files, { format: 'webp' }));
    assert.match(webp.notes, gone);
    const without = { format: 'webp', meta: false };
    assert.doesNotMatch(only(await runTool(page, 'compress-image', files, without)).notes, gone);
  });

  check('collage: rows without enough room are refused', async ({ page }) => {
    const files = Array.from({ length: 24 }, (_, i) => plain(i + '.png', 10, 40));
    const options = { layout: 'rows', cols: 12, gap: 10, width: 400 };
    const { error } = await runTool(page, 'collage', files, options);
    assert.match(error, /do not fit side by side/);
  });

  check('collage: a very flat picture keeps one pixel at least', async ({ page }) => {
    const files = [plain('flat.png', 900, 1), plain('square.png', 50, 50)];
    for (const layout of ['column', 'rows']) {
      const options = { layout, width: 200, margin: 0, gap: 0, format: 'png' };
      only(await runTool(page, 'collage', files, options));
    }
  });

  check('details: an SVG keeps its letters in every encoding', async ({ page }) => {
    const drawing = encoding =>
      `<?xml version="1.0" encoding="${encoding}"?><!-- made by nobody -->` +
      '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="20"><text y="15">Müller</text></svg>';
    const files = [
      text('utf16.svg', '\ufeff' + drawing('UTF-16'), 'utf16le'),
      text('latin.svg', drawing('ISO-8859-1'), 'latin1'),
      text('utf8.svg', drawing('UTF-8')),
    ];
    const { error, notes, results } = await runTool(page, 'strip-metadata', files, {});
    assert.equal(error, '');
    assert.deepEqual(notes, []);
    for (const { name, text: content } of results) {
      assert.match(content, />Müller</, name);
      assert.doesNotMatch(content, /made by nobody/, name);
      assert.doesNotMatch(content, /encoding="(?!UTF-8)/i, name); // it is written as UTF-8
    }
    assert.equal(results.length, 3);
  });

  check('split GIF: a frame that was chosen twice is saved once', async ({ page }) => {
    const options = { frames: [2, 0, 2] };
    const { error, results } = await runTool(page, 'split-gif', [gif('a.gif', 8, 6, 3)], options, [
      [1, 1],
    ]);
    assert.equal(error, '');
    assert.deepEqual(
      results.map(({ name }) => name),
      ['a-1.png', 'a-3.png'],
    );
  });

  check('a long animation can still give its first frame', async ({ page }) => {
    const long = gif('long.gif', 1500, 1000, 130); // 780 MB of pixels
    const options = { w: 100, h: 100, max: 50, format: 'png' };
    const result = only(await runTool(page, 'target-image', [long], options, [[50, 50]]));
    assert.deepEqual(result.colors, [BLACK]);
    assert.match(result.notes, /only the first frame/);
  });

  check('a box hides every pixel that it touches', async ({ page }) => {
    const options = {
      rects: [{ file: 0, x: 0.104, y: 0.104, w: 0.054, h: 0.054 }],
      color: '#000000',
    };
    const at = [
      [10, 10],
      [15, 15],
      [9, 9],
      [16, 16],
    ];
    const result = only(await runTool(page, 'blur-image', [plain('a.png', 100, 100)], options, at));
    assert.deepEqual(result.colors, [BLACK, BLACK, RED, RED]);
  });

  check('a mark is drawn on pictures of any width', async ({ page }) => {
    const wide = plain('wide.png', 70000, 24, WHITE);
    const options = { look: 'tile', text: 'IIIIIIII', size: 3, opacity: 100, color: '#000000' };
    const { error, notes } = await page.evaluate(
      async ({ bytes, options }) => {
        const ctx = DC.makeCtx();
        try {
          const input = new File([Uint8Array.from(bytes)], 'wide.png');
          const [{ blob }] = await DC.run('watermark-image', [input], options, ctx);
          const data = new Uint8Array(await blob.arrayBuffer());
          const { data: pixels } = await DC.img.job('decode', [data, {}]);
          let last = 0;
          for (let i = 0; i < pixels.length; i += 4)
            if (pixels[i] < 128) last = Math.max(last, (i / 4) % 70000);
          return { error: '', notes: [last > 66000 ? 'marked' : 'no mark behind ' + last] };
        } catch (error) {
          return { error: error.message, notes: ctx.notes };
        }
      },
      { bytes: [...wide.buffer], options },
    );
    assert.equal(error, '');
    assert.deepEqual(notes, ['marked']);
  });

  check('a repeated mark shows on a flat picture too', async ({ page }) => {
    const options = {
      look: 'tile',
      text: 'IIII',
      size: 30,
      angle: 0,
      opacity: 100,
      color: '#000000',
    };
    const middle = Array.from({ length: 600 }, (_, x) => [x, 20]);
    const flat = plain('flat.png', 600, 40, WHITE);
    const result = only(await runTool(page, 'watermark-image', [flat], options, middle));
    assert.ok(result.colors.some(([red]) => red < 128));
  });

  check('SVG: it reaches the edge of the picture on all sides', async ({ page }) => {
    const black = text(
      'black.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="33"><path d="M0 0h100v33H0z"/></svg>',
    );
    const corners = [
      [0, 0],
      [776, 0],
      [0, 255],
      [776, 255],
    ];
    const options = { w: 777, format: 'jpeg' };
    const result = only(await runTool(page, 'resize-image', [black], options, corners));
    assert.equal(sizeOf(result), '777 x 256');
    for (const color of result.colors) assert.ok(Math.max(...color) < 6, `an edge is ${color}`);
  });

  check('a fax gets the shape that it had on paper', async ({ page }) => {
    const fax = faxPage(); // 864 x 572 dots
    const png = only(await runTool(page, 'convert-image', [fax], { to: 'png' }));
    assert.equal(sizeOf(png), '864 x 1191');
    assert.match(png.notes, /204 x 98 dots per inch/);
    const half = { mode: 'percent', percent: 50, format: 'jpeg' };
    assert.equal(sizeOf(only(await runTool(page, 'resize-image', [fax], half))), '432 x 596');
  });

  check('a full stop after Arabic text stands on its left', async ({ page }) => {
    const sameBytes = await page.evaluate(async () => {
      const width = 400;
      const height = 120;
      const canvas = DC.img.canvas(width, height);
      canvas.getContext('2d').fillStyle = '#fff';
      canvas.getContext('2d').fillRect(0, 0, width, height);
      const picture = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const RIGHT_TO_LEFT_MARK = '\u200f';
      const written = async line => {
        const options = { look: 'single', opacity: 100, size: 90, text: line };
        const [{ blob }] = await DC.run('watermark-image', [new File([picture], 'a.png')], options);
        return new Uint8Array(await blob.arrayBuffer()).join();
      };
      const line = 'نسخة للبنك فقط!';
      return (await written(line)) === (await written(line + RIGHT_TO_LEFT_MARK));
    });
    assert.ok(sameBytes, 'the exclamation mark stands on the wrong side');
  });

  check('GIF: areas that become solid are reported for every frame', async ({ page }) => {
    const notes = await page.evaluate(async () => {
      const frame = alpha => {
        const canvas = DC.img.canvas(40, 40);
        const pen = canvas.getContext('2d');
        pen.fillStyle = `rgba(200, 30, 30, ${alpha})`;
        pen.fillRect(0, 0, 40, 40);
        return DC.img.fromCanvas(canvas);
      };
      const pictures = [
        { ...(await frame(1)), delay: 100 },
        { ...(await frame(0.5)), delay: 100 },
      ];
      const webp = await DC.img.job('codecs.webpFrames', [pictures, { lossless: true }]);
      const ctx = DC.makeCtx();
      await DC.run('convert-image', [new File([webp], 'a.webp')], { to: 'gif' }, ctx);
      return ctx.notes.join(' | ');
    });
    assert.match(notes, /cannot store half-transparent areas/);
  });
});
