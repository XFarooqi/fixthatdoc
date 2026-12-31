import * as bytes from './bytes.js';
import * as jpg from './jpeg.js';
import * as coef from './jpeg-edit.js';
import * as png from './png.js';
import * as heif from './heif.js';
import * as icc from './icc.js';
import * as codecs from './codecs.js';
import * as dec from './decode.js';
import * as ops from './ops.js';
import * as gif from './gif.js';
import * as pdf from './pdf.js';
import * as target from './target.js';
import * as webp from './webp.js';
import * as meta from './meta.js';
import { resize } from './resize.js';
import { health } from './health.js';
import * as tiff from './tiff.js';
export {
  webp,
  meta,
  bytes,
  jpg,
  coef,
  png,
  heif,
  icc,
  codecs,
  dec,
  ops,
  gif,
  pdf,
  target,
  tiff,
  resize,
  health,
};
export const supply = codecs.supply,
  decode = dec.decode,
  frames = dec.frames,
  sniff = dec.sniff;
/** Icon file: the picture is centred on a clear square, then scaled once per size */
export async function icon(img, sizes = [16, 32, 48, 256]) {
  const s = Math.max(img.width, img.height),
    sq = { data: new Uint8ClampedArray(s * s * 4), width: s, height: s };
  ops.composite(sq, img, (s - img.width) / 2, (s - img.height) / 2);
  return codecs.ico(sizes.map(n => resize(sq, n, n)));
}
