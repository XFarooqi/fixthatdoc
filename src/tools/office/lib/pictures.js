'use strict';
// Pictures inside documents, as PNG files.
const DC = window.DC;
const O = (DC.office ||= {});

const LONGEST = 3000; // pixels. More cannot be seen in a document.
const SVG = { longest: 2000, enlarge: 4 };
const UNKNOWN_SIZE = { width: 600, height: 400 }; // for an SVG that does not tell

async function bytesOf(canvas) {
  const file = await DC.canvasBlob(canvas, 'png');
  canvas.width = canvas.height = 0; // gives the memory back at once
  return new Uint8Array(await file.arrayBuffer());
}

async function drawable({ data, mime }) {
  if (/tiff?$/.test(mime)) {
    const { canvas } = await DC.img.decode(new File([data], 'picture.tif'), { max: 4000 });
    return canvas;
  }
  const address = URL.createObjectURL(new Blob([data], { type: mime }));
  const image = new Image();
  try {
    image.src = address;
    await image.decode();
    return image;
  } finally {
    setTimeout(() => URL.revokeObjectURL(address), 2000);
  }
}

function scaleFor(longer, isSvg) {
  return isSvg ? Math.min(SVG.enlarge, SVG.longest / longer) : Math.min(1, LONGEST / longer);
}

/** Any picture of a document that the browser can show, cut as the document wants it. -> the bytes of a PNG file */
O.toPng = async picture => {
  const source = await drawable(picture);
  const width = source.naturalWidth || source.width || UNKNOWN_SIZE.width;
  const height = source.naturalHeight || source.height || UNKNOWN_SIZE.height;
  const [left, top, right, bottom] = picture.crop ?? [0, 0, 0, 0];
  const part = { width: width * (1 - left - right), height: height * (1 - top - bottom) };
  const scale = scaleFor(Math.max(part.width, part.height), /svg/.test(picture.mime));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(part.width * scale));
  canvas.height = Math.max(1, Math.round(part.height * scale));
  const pen = canvas.getContext('2d');
  pen.drawImage(
    source,
    width * left,
    height * top,
    part.width,
    part.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return bytesOf(canvas);
};

const SHARPNESS = 4; // pixels for a point
const MOST_WORDS = 5000;
const drawnWords = new Map();

function drawWord(text, size, { b: isBold, color = '000000' }) {
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d');
  const font = `${isBold ? 'bold ' : ''}${size * SHARPNESS}px sans-serif`;
  pen.font = font;
  const width = pen.measureText(text).width || size * SHARPNESS;
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(size * SHARPNESS * 1.4);
  pen.font = font; // the canvas forgets it with a new size
  pen.fillStyle = '#' + color.replace('#', '');
  pen.textBaseline = 'alphabetic';
  pen.fillText(text, 0, size * SHARPNESS * 1.1);
  const [, code] = canvas.toDataURL('image/png').split(',');
  const height = canvas.height / SHARPNESS;
  return {
    data: Uint8Array.from(atob(code), letter => letter.charCodeAt(0)),
    mime: 'image/png',
    w: width / SHARPNESS,
    h: height,
    d: height - size * 1.1, // how far it goes below the line
  };
}

/**
 * Letters that no built-in font has, such as Chinese, Hindi or emoji: drawn with a font of this device, as a small picture. The
 * text stays behind it. `token` comes from the text engine: its look in s, its size in fs.
 */
O.drawnByDevice = (text, token) => {
  DC.checkCanvas();
  const size = token.fs || token.size;
  const { color, b } = token.s;
  const key = [text, size, color, b].join('|');
  if (drawnWords.size > MOST_WORDS) drawnWords.clear();
  if (!drawnWords.has(key)) drawnWords.set(key, drawWord(text, size, token.s));
  return drawnWords.get(key);
};
