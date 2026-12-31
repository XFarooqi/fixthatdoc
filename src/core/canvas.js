'use strict';
// Taking pictures out of a canvas. Browsers can give something else than what was drawn, without a word.
const DC = window.DC;

const SIZE = 16;
let isHonest = false; // stays false after a failure, because the user can allow it in the meantime

function givesBackWhatWasDrawn() {
  const context = DC.el('canvas', { width: SIZE, height: SIZE }).getContext('2d');
  const drawn = context.createImageData(SIZE, SIZE);
  for (let i = 0; i < drawn.data.length; i++) drawn.data[i] = i % 4 === 3 ? 255 : (i * 37) % 256;
  context.putImageData(drawn, 0, 0);
  const { data } = context.getImageData(0, 0, SIZE, SIZE);
  return data.every((value, i) => value === drawn.data[i]);
}

/**
 * Call this before pixels are read from a canvas. Privacy settings change them: private windows of
 * Safari add a little noise, "resist fingerprinting" in Firefox and Tor gives nothing but noise.
 */
DC.checkCanvas = () => {
  isHonest ||= givesBackWhatWasDrawn();
  if (!isHonest)
    throw new DC.UserError(
      'A privacy setting of this browser changes the pictures that a page reads, so this cannot be done correctly here. Use a normal window instead of a private one, allow canvas access for this page, or use another browser.',
    );
};

/** A canvas as a file of a kind such as "jpeg". quality is a number from 0 to 1. */
DC.canvasBlob = async (canvas, kind, quality) => {
  DC.checkCanvas();
  const type = DC.MIME[kind];
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
  if (!blob)
    throw new DC.UserError(
      'Your device has no memory left for a picture of this size. Choose a lower resolution.',
    );
  // The rules say that a browser gives PNG for every format it cannot write.
  if (blob.type !== type)
    throw new DC.UserError('This browser cannot write ' + DC.ext(kind).toUpperCase() + ' files.');
  return blob;
};
