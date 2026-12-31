'use strict';
// Fields and comments of a page are drawn above everything that is added to it. The preview shows them on top as well.
const DC = window.DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const SAME = 12; // the largest difference between two pixels that look the same, summed over the colours

/** The pixels of a page picture that come from fields and comments, as ImageData, or null when there are none. */
E.onTop = async (doc, page, picture) => {
  if (!P.canReadPixels()) return null;
  if (!(await E.above(doc, page)).length) return null;
  const maxSide = Math.max(picture.width, picture.height);
  const without = await P.canvas(doc, page, { maxSide, forms: false });
  try {
    const { width, height } = picture;
    if (without.width !== width || without.height !== height) return null; // another page is shown by now
    const pixelsOf = canvas => canvas.getContext('2d').getImageData(0, 0, width, height);
    const result = pixelsOf(picture);
    const { data } = result;
    const other = pixelsOf(without).data;
    for (let i = 0; i < data.length; i += 4) {
      const difference =
        Math.abs(data[i] - other[i]) +
        Math.abs(data[i + 1] - other[i + 1]) +
        Math.abs(data[i + 2] - other[i + 2]);
      if (difference < SAME) data[i + 3] = 0;
    }
    return result;
  } finally {
    P.free(without);
  }
};
