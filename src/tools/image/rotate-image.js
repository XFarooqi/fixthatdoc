'use strict';
// Rotate and flip image: quarter turns and mirroring without loss for JPG files, and straightening by a few degrees.
const DC = window.DC;
const I = (DC.img ||= {});

const TURNS = { 0: 'none', 90: 'rot90', 180: 'rot180', 270: 'rot270' }; // as the engine calls them

const radians = degrees => (degrees * Math.PI) / 180;

/**
 * A picture turned by some degrees. { outer }: the upright rectangle around it. { inner }: the largest one inside it with
 * the shape of the picture.
 */
function turnedSize(width, height, degrees) {
  const angle = radians(Math.abs(degrees));
  const outer = {
    width: width * Math.cos(angle) + height * Math.sin(angle),
    height: width * Math.sin(angle) + height * Math.cos(angle),
  };
  const scale = Math.min(width / outer.width, height / outer.height);
  return { outer, inner: { width: width * scale, height: height * scale } };
}

/* ---------- running ---------- */

/** The turn and the mirroring together as one operation of the engine. */
async function operationFor({ turn, flip }) {
  const { coef } = await I.engine();
  return flip === 'none' ? TURNS[turn] : coef.compose(TURNS[turn], flip);
}

/** The turned JPG file, or null when it has to be saved again for that. */
async function turnWithoutLoss(file, operation, { edge }, ctx) {
  const bytes = await file.bytes();
  await I.checkComplete(file, bytes, ctx);
  const turned = await I.transformJpeg(bytes, { op: operation, trim: edge === 'trim' }, ctx);
  if (!turned) return null;
  const cut = turned.trimmed.w + turned.trimmed.h;
  if (cut)
    ctx.note(
      `"${file.name}": ${DC.plural(cut, 'pixel')} at one edge ${cut === 1 ? 'was' : 'were'} cut ` +
        'so that the rest keeps its exact quality.',
      'fact',
    );
  return {
    name: file.stem + '-rotated.jpg',
    blob: DC.blob(await I.dropGps(turned.bytes, 'jpeg', ctx), 'jpeg'),
    note: `${turned.width} x ${turned.height} pixels, no quality loss`,
  };
}

async function straighten(picture, { angle, corners, bg }, ctx) {
  const { width, height } = picture;
  const isFilled = corners === 'fill';
  const background = isFilled ? I.rgba(bg) : [0, 0, 0, 0];
  const turned = await I.finalJob('ops.rotateFree', [picture, angle, background], ctx);
  if (isFilled) return turned;
  // One pixel less at each side, because the edge of the turned picture is half clear.
  const { inner } = turnedSize(width, height, angle);
  const [wide, high] = [inner.width, inner.height].map(side => Math.max(1, Math.floor(side) - 2));
  const left = Math.round((turned.width - wide) / 2);
  const top = Math.round((turned.height - high) / 2);
  return I.finalJob('ops.crop', [turned, left, top, wide, high], ctx);
}

async function rotate(file, options, operation, ctx) {
  if (file.kind === 'jpeg' && !options.angle) {
    const turned = await turnWithoutLoss(file, operation, options, ctx);
    if (turned) return turned;
  }
  return I.change(file, ctx, { suffix: '-rotated' }, async picture => {
    const turned =
      operation === 'none' ? picture : await I.finalJob('ops.orient', [picture, operation], ctx);
    return options.angle ? straighten(turned, options, ctx) : turned;
  });
}

/* ---------- the preview ---------- */

/** The picture after the turn and the mirroring. */
function drawTurned(picture, { turn, flip }) {
  const isSideways = turn % 180 !== 0;
  const { width, height } = picture;
  const canvas = isSideways ? I.canvas(height, width) : I.canvas(width, height);
  const pen = canvas.getContext('2d');
  pen.translate(canvas.width / 2, canvas.height / 2);
  pen.scale(flip === 'fliph' ? -1 : 1, flip === 'flipv' ? -1 : 1);
  pen.rotate(radians(turn));
  pen.drawImage(picture, -width / 2, -height / 2);
  return canvas;
}

function drawStraightened(picture, { angle, corners, bg }) {
  const { width, height } = picture;
  const { outer, inner } = turnedSize(width, height, angle);
  const size = corners === 'cut' ? inner : outer;
  const canvas = I.canvas(size.width, size.height);
  const pen = canvas.getContext('2d');
  if (corners !== 'cut') {
    pen.fillStyle = bg;
    pen.fillRect(0, 0, canvas.width, canvas.height);
  }
  pen.translate(canvas.width / 2, canvas.height / 2);
  pen.rotate(radians(angle));
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, -width / 2, -height / 2);
  return canvas;
}

const view = (host, files, api) =>
  I.livePreview(host, files, api, async file => {
    const { canvas: picture, width, height } = await I.preview(file);
    const options = api.opts;
    const turned = drawTurned(picture, options);
    if (!options.angle) {
      const isSideways = options.turn % 180 !== 0;
      const becomes = isSideways ? I.dimensions(height, width) : I.dimensions(width, height);
      const quality = file.kind === 'jpeg' ? ', without quality loss' : '';
      const text = `${I.dimensions(width, height)} becomes ${becomes}${quality}`;
      return { canvas: turned, text };
    }
    const canvas = drawStraightened(turned, options);
    const scale = width / picture.width;
    const size = I.dimensions(canvas.width * scale, canvas.height * scale);
    return { canvas, text: `Result: about ${size}. Straightening saves the picture again.` };
  });

/* ---------- the tool ---------- */

DC.tool({
  id: 'rotate-image',
  name: 'Rotate and flip image',
  icon: 'rotate-cw',
  desc: 'Turn, mirror or straighten. JPG files are turned without quality loss',
  keywords: 'turn mirror straighten sideways upside down flip horizontal vertical',
  accept: ['image'],
  action: 'Rotate',
  options: [
    {
      id: 'turn',
      type: 'seg',
      label: 'Turn',
      def: 90,
      choices: [
        [0, 'No turn'],
        [90, 'Right'],
        [180, 'Half'],
        [270, 'Left'],
      ],
    },
    {
      id: 'flip',
      type: 'seg',
      label: 'Mirror',
      def: 'none',
      choices: [
        ['none', 'No'],
        ['fliph', 'Left to right'],
        ['flipv', 'Top to bottom'],
      ],
    },
    {
      id: 'angle',
      type: 'range',
      label: 'Straighten',
      def: 0,
      min: -45,
      max: 45,
      step: 0.5,
      unit: '°',
    },
    {
      id: 'corners',
      type: 'seg',
      label: 'Corners after straightening',
      def: 'cut',
      choices: [
        ['cut', 'Cut off'],
        ['fill', 'Fill'],
      ],
      show: options => !!options.angle,
    },
    {
      id: 'bg',
      type: 'color',
      label: 'Fill colour',
      def: '#ffffff',
      show: options => !!options.angle && options.corners === 'fill',
    },
    {
      id: 'edge',
      type: 'select',
      label: 'JPG with an uneven edge',
      more: true,
      def: 'trim',
      choices: [
        ['trim', 'Cut a thin strip, no loss'],
        ['save', 'Keep every pixel, save again'],
      ],
      show: options => !options.angle,
      help: 'Some JPG files have a strip of up to 15 pixels that cannot be turned without loss.',
    },
  ],
  view,
  async run(files, options, ctx) {
    const operation = await operationFor(options);
    if (operation === 'none' && !options.angle)
      throw new DC.UserError('Choose a turn, a mirror direction or an angle first.');
    return I.each(files, ctx, (file, _, fileCtx) => rotate(file, options, operation, fileCtx));
  },
});
