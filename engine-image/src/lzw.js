// Unpacks LZW data, as GIF and TIFF files have it.

const LONGEST_CODE = 12; // bits

/**
 * Writes the unpacked numbers into target and returns how many there are. When the data is damaged or ends too
 * early, they are fewer than fit into the target.
 *   minimum   the bits of one number
 *   isTiff    TIFF starts with the highest bit of a byte, and makes its codes longer one code earlier than GIF
 */
export function unpackLzw(data, target, { minimum = 8, isTiff = false } = {}) {
  if (minimum < 1 || minimum > 8) return 0;
  const clear = 1 << minimum;
  const end = clear + 1;
  // Every code above `end` stands for the numbers of an older code and one more.
  const older = new Uint16Array(1 << LONGEST_CODE);
  const added = new Uint8Array(1 << LONGEST_CODE);
  const waiting = new Uint8Array(1 << LONGEST_CODE); // the numbers of a code, the last one first
  for (let i = 0; i < clear; i++) added[i] = i;
  const early = isTiff ? 1 : 0;
  let size = minimum + 1;
  let next = end + 1;
  let previous = -1;
  let first = 0; // number at the start of the previous code
  let bits = 0;
  let bitCount = 0;
  let from = 0;
  let to = 0;
  while (to < target.length) {
    while (bitCount < size) {
      if (from === data.length) return to;
      bits = isTiff ? (bits << 8) | data[from++] : bits | (data[from++] << bitCount);
      bitCount += 8;
    }
    bitCount -= size;
    let code = (isTiff ? bits >>> bitCount : bits) & ((1 << size) - 1);
    if (!isTiff) bits >>>= size;
    if (code === clear) {
      size = minimum + 1;
      next = end + 1;
      previous = -1;
      continue;
    }
    // A code can be one ahead of the table, but not more. Following such a code could go round in circles.
    if (code === end || code > next || (previous < 0 && code > end)) break;
    const current = code;
    let length = 0;
    if (code === next) {
      waiting[length++] = first;
      code = previous;
    }
    while (code > end) {
      waiting[length++] = added[code];
      code = older[code];
    }
    first = added[code];
    waiting[length++] = first;
    if (previous >= 0 && next < 1 << LONGEST_CODE) {
      older[next] = previous;
      added[next++] = first;
      if (next + early === 1 << size && size < LONGEST_CODE) size++;
    }
    previous = current;
    while (length && to < target.length) target[to++] = waiting[--length];
  }
  return to;
}
