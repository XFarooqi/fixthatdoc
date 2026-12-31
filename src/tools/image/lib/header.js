'use strict';
// What the beginning of a picture file says about the picture. Nothing is decoded for this, so it takes no time.
const DC = window.DC;
const I = (DC.img ||= {});

const READERS = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', heic: 'heif' }; // parts of the engine

/**
 * The facts that the engine finds in the header, with width, height, dpi, dpiX and dpiY of the upright picture. Null for
 * other kinds of files, and for damaged ones: the user is told about those when they are opened. bytes: the content of
 * the file, for a caller that has read it already.
 */
I.headerOf = async (source, bytes) => {
  const reader = READERS[source.kind];
  if (!reader) return null;
  const engine = await I.engine();
  try {
    const facts = engine[reader].info(bytes || (await source.bytes()));
    const { width, height, dpi } = facts;
    const isSideways = facts.orientation >= 5;
    return {
      ...facts,
      width: isSideways ? height : width,
      height: isSideways ? width : height,
      ...I.resolution(isSideways && dpi ? [dpi].flat().reverse() : dpi),
    };
  } catch {
    return null;
  }
};
