// A page as fax machines send it. It has more dots across than down, so it looks flat when that is forgotten.
import { file } from './samples.mjs';

/** A white page: 864 x 572 dots, 204 of them per inch across and 98 down. */
export function faxPage() {
  const [width, height] = [864, 572];
  const [SHORT, LONG, RATIONAL] = [3, 4, 5];
  const pixels = Buffer.alloc((width / 8) * height, 255);
  const FIELDS = 11;
  const resolutions = 8 + 2 + FIELDS * 12 + 4;
  const start = resolutions + 16;
  const fields = [
    [256, LONG, width],
    [257, LONG, height],
    [258, SHORT, 1], // bits
    [259, SHORT, 1], // not compressed
    [262, SHORT, 1], // 0 is black
    [273, LONG, start],
    [277, SHORT, 1],
    [278, LONG, height],
    [279, LONG, pixels.length],
    [282, RATIONAL, resolutions],
    [283, RATIONAL, resolutions + 8],
  ];
  const head = Buffer.alloc(start);
  head.write('II*\0', 'latin1');
  head.writeUInt32LE(8, 4);
  head.writeUInt16LE(FIELDS, 8);
  for (const [index, [tag, type, value]] of fields.entries()) {
    const at = 10 + index * 12;
    head.writeUInt16LE(tag, at);
    head.writeUInt16LE(type, at + 2);
    head.writeUInt32LE(1, at + 4);
    head.writeUInt32LE(value, at + 8);
  }
  for (const [index, value] of [204, 1, 98, 1].entries())
    head.writeUInt32LE(value, resolutions + index * 4);
  return file('fax.tif', Buffer.concat([head, pixels]));
}
