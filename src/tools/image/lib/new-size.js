'use strict';
// Pictures that get another size or shape: how large an SVG has to be drawn for it, and what the preview shows.
const DC = window.DC;
const I = (DC.img ||= {});

const MOST_DRAWN = 1e8; // pixels of an SVG of which only a part is used
const PREVIEW_SIDE = 1200;

/**
 * Options for I.open, so that an SVG is drawn at its final size and never enlarged afterwards. Nothing for other files.
 * mode: "cover" fills width x height and stands out, "pad" fits inside, "stretch" gets exactly this size. part: the size of
 * the part that is used, as fractions of the picture { w, h }.
 */
I.drawnFor = async (source, { width, height }, mode, part) => {
  if (source.kind !== 'svg') return {};
  if (mode === 'stretch') return { svgWidth: width, svgHeight: height };
  const full = await I.size(source);
  const { w, h } = part || { w: 1, h: 1 };
  const scales = [width / (full.width * w), height / (full.height * h)];
  let scale = mode === 'cover' ? Math.max(...scales) : Math.min(...scales);
  if (part) scale = Math.min(scale, Math.sqrt(MOST_DRAWN / (full.width * full.height)));
  const drawn = I.scaled(full, scale);
  return { svgWidth: drawn.width, svgHeight: drawn.height };
};

/** Where a picture goes in a frame of another shape, as arguments for drawImage: [x, y, width, height]. */
I.placeIn = (frame, { width, height }, mode) => {
  if (mode === 'stretch') return [0, 0, frame.width, frame.height];
  const scales = [frame.width / width, frame.height / height];
  const scale = mode === 'cover' ? Math.max(...scales) : Math.min(...scales);
  const [wide, high] = [width * scale, height * scale];
  return [(frame.width - wide) / 2, (frame.height - high) / 2, wide, high];
};

/** What a picture looks like in its new size, for I.livePreview. preview: from I.preview. */
I.previewOfSize = (preview, size, { mode = 'stretch', background } = {}) => {
  const { width, height } = I.within(size, PREVIEW_SIDE);
  const canvas = I.canvas(width, height);
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  if (mode === 'pad') {
    pen.fillStyle = background;
    pen.fillRect(0, 0, width, height);
  }
  pen.drawImage(preview.canvas, ...I.placeIn(canvas, preview, mode));
  if (size.width === preview.width && size.height === preview.height)
    return { canvas, text: `Stays ${I.dimensions(size.width, size.height)}` };
  const isLarger = size.width > preview.width || size.height > preview.height;
  const text =
    I.dimensions(preview.width, preview.height) +
    ' becomes ' +
    I.dimensions(size.width, size.height) +
    (isLarger && !preview.isVector ? '. Enlarging adds no detail.' : '');
  return { canvas, text };
};
