'use strict';
// Changes to JPG files whose picture is not decoded, so that it keeps its exact quality.
const DC = window.DC;
const I = (DC.img ||= {});

const HUFFMAN_CODED = 2; // the highest number of a frame header (SOF) of this kind: baseline to progressive

/** Is this the kind of JPG that every program reads? header: from I.headerOf. */
I.isCommonJpeg = ({ bits, sof }) => bits === 8 && sof <= HUFFMAN_CODED;

/** Turns, cuts or packs a JPG file, see coef.losslessTransform in the engine. Null when this file does not allow it. */
I.transformJpeg = async (bytes, options, ctx) => {
  try {
    const result = await I.job('coef.losslessTransform', [bytes, options], ctx);
    return result.ok ? result : null;
  } catch (error) {
    if (error instanceof DC.Cancelled) throw error;
    return null;
  }
};
