'use strict';
// How many dots per inch a picture has. There are two values, because fax machines write twice as many dots across as
// down. On a screen all dots are square, so such a page would look half as high as it is on paper.
const DC = window.DC;
const I = (DC.img ||= {});

const NEARLY_EQUAL = 1.02; // that comes from rounding
const MOST_UNEQUAL = 2.5; // values that are farther apart are a mistake in the file

const sensible = dots => (dots >= 10 && dots < 20000 ? Math.round(dots) : null);

/**
 * The resolution from a file as { dpi, dpiX, dpiY }: numbers, or null when the file says nothing sensible. value is one
 * number, or two for across and down. dpiX and dpiY are equal unless the dots of the picture are not square.
 */
I.resolution = value => {
  const [dpiX, dpiY] = [value, value].flat().slice(0, 2).map(sensible);
  const ratio = Math.max(dpiX / dpiY, dpiY / dpiX);
  const isUnequal = ratio > NEARLY_EQUAL && ratio <= MOST_UNEQUAL;
  return { dpi: dpiX, dpiX, dpiY: isUnequal ? dpiY : dpiX };
};

/** The resolution of a picture as the engine writes it into a file: one number, or two for across and down. */
I.dotsOf = ({ dpi, dpiX, dpiY }) => (dpiX === dpiY ? dpi : [dpiX, dpiY]);

/** What the size and the resolution of a picture become with square dots. The finer direction stays as it is. */
I.squareSize = ({ width, height, dpi, dpiX, dpiY }) => {
  if (dpiX === dpiY) return { width, height, dpi, dpiX, dpiY };
  const finer = Math.max(dpiX, dpiY);
  return {
    width: Math.round((width * finer) / dpiX),
    height: Math.round((height * finer) / dpiY),
    dpi: finer,
    dpiX: finer,
    dpiY: finer,
  };
};

/** The same picture with square dots. It is enlarged for that, so nothing is lost. */
I.withSquareDots = async (picture, ctx) => {
  const size = I.squareSize(picture);
  if (size.width === picture.width && size.height === picture.height) return picture;
  const kernel = 'mitchell'; // without the light lines that sharper ones draw around letters
  const args = [picture, size.width, size.height, { kernel }];
  return { ...picture, ...(await I.finalJob('resize', args, ctx)), ...size };
};
