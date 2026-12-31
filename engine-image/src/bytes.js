// Byte helpers shared by every module. No DOM.
import { zlibSync } from 'fflate';

export const te = new TextEncoder();
export const u8 = x => (x instanceof Uint8Array ? x : new Uint8Array(x));
export function concat(...parts) {
  parts = parts.flatMap(p => (Array.isArray(p) && typeof p[0] !== 'number' ? p : [p]));
  let n = 0; // number[] and lists of arrays both accepted
  for (const p of parts) n += p.length;
  const o = new Uint8Array(n);
  n = 0;
  for (const p of parts) {
    o.set(p, n);
    n += p.length;
  }
  return o;
}
export const ascii = (b, o, n) => {
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]);
  return s;
};
export const be16 = (b, o) => (b[o] << 8) | b[o + 1];
export const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
export const le16 = (b, o) => b[o] | (b[o + 1] << 8);
export const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
export const pbe32 = v => new Uint8Array([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
export const pbe16 = v => new Uint8Array([(v >>> 8) & 255, v & 255]);
let T;
export function crc32(b) {
  if (!T) {
    T = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      T[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/**
 * A colour or transparency value as a whole number. A Uint8ClampedArray should round by itself, but Safari 16.4 and
 * 17.0 cut the fraction off, so that an opaque pixel (254.99998) becomes slightly transparent.
 */
export const whole = value => (value + 0.5) | 0;
const UNSUPPORTED = 'Unsupported: ';
/**
 * For a file that is not damaged, but of a kind that this app cannot read. what: "LZMA compression", so that a
 * sentence can use it.
 */
export const refuse = what => {
  throw new Error(UNSUPPORTED + what);
};
export const isUnsupported = error => String(error?.message).startsWith(UNSUPPORTED);
// TRAP: inside a Blob worker opened from file://, Safari cannot read Blobs (blob.stream(), blob.arrayBuffer() fail with
// "The I/O read operation failed"). So bytes are written straight into the stream and never wrapped in a Blob.
async function pipe(bytes, stream) {
  const w = stream.writable.getWriter();
  (async () => {
    for (let o = 0; o < bytes.length; o += 1 << 20) await w.write(bytes.subarray(o, o + (1 << 20)));
    await w.close();
  })().catch(() => {});
  const r = stream.readable.getReader(),
    parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    parts.push(value);
    n += value.length;
  }
  const out = new Uint8Array(n);
  n = 0;
  for (const p of parts) {
    out.set(p, n);
    n += p.length;
  }
  return out;
}
/** Unpacks zlib data. */
export const inflate = bytes => pipe(bytes, new DecompressionStream('deflate'));

/** The checksum at the end of zlib data. */
function adler32(bytes) {
  const PRIME = 65521;
  const BLOCK = 3800; // the longest that keeps both sums inside 31 bits, where whole numbers are fastest
  let sum = 1;
  let sumOfSums = 0;
  for (let start = 0; start < bytes.length; start += BLOCK) {
    const end = Math.min(start + BLOCK, bytes.length);
    for (let i = start; i < end; i++) {
      sum += bytes[i];
      sumOfSums += sum;
    }
    sum %= PRIME;
    sumOfSums %= PRIME;
  }
  return ((sumOfSums << 16) | sum) >>> 0;
}

/** Packs bytes as zlib data, the way PNG, TIFF and PDF files hold them. */
export async function deflate(bytes) {
  const packed = await pipe(bytes, new CompressionStream('deflate'));
  // Safari 16.4 sometimes loses the end of the data without an error, and the file would be broken.
  const isWhole = be32(packed, packed.length - 4) === adler32(bytes);
  return isWhole ? packed : zlibSync(bytes);
}
