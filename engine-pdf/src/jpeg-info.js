// Facts from the header of a JPEG file, without decoding it.

/** The sum of the usual table for the brightness at quality 50. The tables of other qualities are multiples of it. */
const USUAL_SUM = 3688;
const TABLE_LENGTH = 64;

/** The quality from 1 to 100 that the usual encoders were asked for, from the sum of the table for the brightness. */
function qualityFrom(sum) {
  const percent = (sum / USUAL_SUM) * 100;
  const quality = percent <= 100 ? (200 - percent) / 2 : 5000 / percent;
  return Math.max(1, Math.min(100, Math.round(quality)));
}

/** The sum of the first table in a segment with tables, or null when that table is not there. */
function brightnessSum(data) {
  for (let at = 0; at < data.length;) {
    const isWide = data[at] >> 4 > 0;
    const number = data[at] & 15;
    at++;
    let sum = 0;
    for (let i = 0; i < TABLE_LENGTH; i++) {
      sum += isWide ? (data[at] << 8) | data[at + 1] : data[at];
      at += isWide ? 2 : 1;
    }
    if (number === 0) return sum;
  }
  return null;
}

const isFrame = marker => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
const standsAlone = marker => (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01;

/** The segments in front of the picture data: [marker, data]. */
function* segments(jpeg) {
  for (let at = 2; at + 4 < jpeg.length;) {
    const marker = jpeg[at + 1];
    if (jpeg[at] !== 0xff || marker === 0xff) at++;
    else if (marker === 0xd9 || marker === 0xda) return;
    else if (standsAlone(marker)) at += 2;
    else {
      const length = (jpeg[at + 2] << 8) | jpeg[at + 3];
      yield [marker, jpeg.subarray(at + 4, at + 2 + length)];
      at += 2 + length;
    }
  }
}

/**
 * { width, height, comps, quality, adobe }, or null when the data are no JPEG. comps: numbers for each pixel. adobe: how the
 * colours are stored, from the marker that Adobe programs write, null without it.
 */
export function jpegInfo(jpeg) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null;
  const info = { width: 0, height: 0, comps: 0, quality: null, adobe: null };
  for (const [marker, data] of segments(jpeg)) {
    if (marker === 0xdb) {
      const sum = brightnessSum(data);
      if (sum !== null) info.quality = qualityFrom(sum);
    } else if (isFrame(marker)) {
      info.height = (data[1] << 8) | data[2];
      info.width = (data[3] << 8) | data[4];
      info.comps = data[5];
    } else if (marker === 0xee && data[0] === 0x41 && data[1] === 0x64) info.adobe = data[11];
  }
  return info;
}
