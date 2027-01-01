'use strict';
// Watermark PDF. How the mark is drawn is in lib/watermark.js.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

/** The ready-made style. */
const BANK = {
  kind: 'text',
  layout: 'two',
  color: '#ff0000',
  opacity: 15,
  scale: 100,
  angle: 0,
  bold: true,
  layer: 'over',
  exact: true,
};

const isCustom = ({ preset }) => preset === 'custom';
const effective = options => (isCustom(options) ? options : { ...options, ...BANK });
const strengthOf = ({ opacity }) => DC.clamp(Number(opacity) / 100, 0.01, 1);
const readPicture = async file => P.picture(await P.src(file));

/** The preview, and the button for the picture. */
class WatermarkView {
  constructor(host, files, api, doc) {
    Object.assign(this, { api, doc, picture: null });
    this.running = P.pending();
    const input = el('input', {
      type: 'file',
      hidden: true,
      accept: DC.acceptAttr(['image']),
      'aria-label': 'Watermark picture',
      onchange: () => {
        if (input.files[0]) this.running.add(this.choose(input.files[0]));
      },
    });
    this.fileName = el('span', { class: 'pdf-hint' }, 'No picture chosen yet.');
    const button = P.btn('Choose picture', 'image', () => input.click());
    this.row = el('div', { class: 'pdf-bar' }, button, input, this.fileName);
    host.append(this.row);
    const hint = `Preview of the first file. All ${files.length} files get the same watermark.`;
    this.preview = P.preview(
      host,
      doc.numPages,
      page => this.draw(page),
      files.length > 1 ? hint : '',
    );
  }

  async start() {
    const { $mark: kept } = this.api.opts; // from before, when files were added or removed
    if (kept) {
      this.picture = await readPicture(kept);
      this.fileName.textContent = kept.name;
    }
    this.api.onOpts(() => {
      this.showRow();
      this.preview.later();
    });
    this.showRow();
    this.preview.now();
  }

  showRow() {
    this.row.hidden = effective(this.api.opts).kind !== 'image';
  }

  async choose(file) {
    try {
      this.picture = await readPicture(file);
    } catch (error) {
      const problem = P.reason(error, 'This picture could not be used');
      this.api.say(problem);
      return problem;
    }
    this.api.opts.$mark = file;
    this.fileName.textContent = file.name;
    this.api.changed();
    this.preview.now();
    return '';
  }

  /** The preview of one page. */
  draw(page) {
    const { doc, picture } = this;
    const options = effective(this.api.opts);
    if (!P.pages(options.pages, doc.numPages).includes(page))
      return P.canvas(doc, page, { maxSide: 1100 });
    const drawMark = (overlay, width, height) => {
      if (options.kind === 'image' && !picture)
        throw new UserError('Choose a picture for the watermark.');
      return P.drawWatermark(overlay, { width, height }, options, picture);
    };
    return P.previewOver(doc, page, drawMark, options.layer === 'under', strengthOf(options));
  }

  destroy() {
    this.preview.destroy();
    P.close(this.doc);
  }
}

/** The overlay with the marks, and which of its pages goes on which page of the file. Pages of one size share a mark. */
async function marksFor(pages, sizes, options, picture) {
  const overlay = await P.overlay();
  const drawn = new Map();
  const items = [];
  for (const page of pages) {
    const { w: width, h: height } = sizes[page];
    const key = `${width.toFixed(1)}x${height.toFixed(1)}`;
    if (!drawn.has(key)) {
      drawn.set(key, overlay.count);
      await P.drawWatermark(overlay, { width, height }, options, picture);
    }
    const behind = options.layer === 'under';
    items.push({ page, from: drawn.get(key), behind, opacity: strengthOf(options) });
  }
  return { overlay, items };
}

P.tool({
  id: 'watermark-pdf',
  name: 'Watermark PDF',
  icon: 'stamp',
  desc: 'Put text or a picture across pages',
  keywords: 'add stamp logo copy draft confidential banking use only diagonal',
  accept: ['pdf'],
  action: 'Add watermark',
  options: [
    {
      id: 'preset',
      type: 'seg',
      label: 'Style',
      def: 'bank',
      choices: [
        ['bank', 'Red, two diagonal lines'],
        ['custom', 'Custom'],
      ],
    },
    {
      id: 'kind',
      type: 'seg',
      label: 'Watermark',
      def: 'text',
      choices: [
        ['text', 'Text'],
        ['image', 'Picture'],
      ],
      show: isCustom,
    },
    {
      id: 'text',
      type: 'textarea',
      label: 'Text',
      rows: 2,
      def: 'FOR BANKING USE ONLY',
      show: options => !isCustom(options) || options.kind === 'text',
    },
    {
      id: 'layout',
      type: 'select',
      label: 'Layout',
      def: 'one',
      choices: [
        ['one', 'Corner to corner'],
        ['two', 'Corner to corner, twice'],
        ['place', 'One place'],
        ['tile', 'Repeated all over'],
      ],
      show: isCustom,
    },
    {
      id: 'pos',
      type: 'pos9',
      label: 'Place',
      def: 'center',
      show: options =>
        isCustom(options) &&
        (options.layout === 'place' || (options.kind === 'image' && options.layout !== 'tile')),
    },
    {
      id: 'angle',
      type: 'range',
      label: 'Rotation',
      def: 0,
      min: -90,
      max: 90,
      step: 5,
      unit: '°',
      show: options =>
        isCustom(options) &&
        (options.kind === 'image' || options.layout === 'place' || options.layout === 'tile'),
    },
    {
      id: 'scale',
      type: 'range',
      label: 'Size',
      def: 100,
      min: 20,
      max: 200,
      step: 5,
      unit: '%',
      show: isCustom,
    },
    {
      id: 'opacity',
      type: 'range',
      label: 'Opacity',
      def: 15,
      min: 5,
      max: 100,
      step: 5,
      unit: '%',
      show: isCustom,
    },
    {
      id: 'color',
      type: 'color',
      label: 'Colour',
      def: '#ff0000',
      show: options => isCustom(options) && options.kind === 'text',
    },
    {
      id: 'bold',
      type: 'check',
      label: 'Bold',
      def: true,
      show: options => isCustom(options) && options.kind === 'text',
    },
    {
      id: 'layer',
      type: 'seg',
      label: 'Layer',
      def: 'over',
      choices: [
        ['over', 'Over the page'],
        ['under', 'Under the page'],
      ],
      show: isCustom,
      help: 'Under works only where the page has no background of its own. Scans always have one.',
    },
    DC.pagesOption,
    {
      id: 'hard',
      type: 'check',
      label: 'Make it hard to remove',
      def: false,
      help: 'Turns each marked page into one picture with the mark burned in. Text on those pages can no longer be selected, searched or read aloud, and the file may grow.',
    },
    {
      id: 'dpi',
      type: 'number',
      label: 'Picture sharpness, in dpi',
      def: 200,
      min: 72,
      max: 400,
      step: 1,
      show: options => options.hard,
    },
  ],
  async view(host, files, api) {
    const doc = await P.view(await P.open(files[0], api), { own: true });
    const view = new WatermarkView(host, files, api, doc);
    await view.start();
    return {
      data: async () => {
        await view.running.all();
        return { image: api.opts.$mark || null };
      },
      destroy: () => view.destroy(),
    };
  },
  async run(files, given, ctx) {
    const options = effective(given);
    let picture = null;
    if (options.kind === 'image') {
      if (!options.image) throw new UserError('Choose a picture for the watermark.');
      picture = await readPicture(options.image);
    } else P.color(await P.lib(), options.color); // refuses what is no colour
    return P.each(files, ctx, async (file, fileCtx) => {
      const bytes = await P.openToChange(file, fileCtx);
      const { pages: sizes } = await P.info(bytes, fileCtx);
      const pages = [...new Set(P.pages(options.pages, sizes.length))];
      fileCtx.progress(0.3, 'Drawing the watermark');
      const { overlay, items } = await marksFor(pages, sizes, options, picture);
      const steps = [{ op: 'stamp', overlay: await overlay.bytes(fileCtx), items }];
      const job = P.job(fileCtx, [bytes]);
      let { bytes: marked } = await P.engine('edit', { bytes, steps }, null, job);
      if (options.hard) {
        const dpi = DC.clamp(Number(options.dpi) || 200, 72, 400);
        marked = await P.rasterise(marked, pages, { dpi }, fileCtx, part =>
          fileCtx.progress(0.4 + 0.55 * part, 'Turning pages into pictures'),
        );
        ctx.note(
          `Marked pages are now pictures at ${dpi} dpi with the mark burned in. Their text can no longer be selected, searched or read aloud.`,
        );
      } else
        ctx.note(
          'The watermark is a separate layer. Anyone with a PDF editor can take it off. Turn on "Make it hard to remove" if that matters.',
        );
      return P.out(`${file.stem}-watermarked`, marked, `${DC.plural(pages.length, 'page')} marked`);
    });
  },
});
