// Matrix/TRC ICC profile (Display P3, Adobe RGB, camera sRGB variants) -> sRGB, in place, without canvas.
// Needed because WASM decoders return raw numbers: iPhone HEIC is Display P3 and looks washed out if treated as sRGB.
import { be32, be16, ascii } from './bytes.js';

const HEADER_LENGTH = 128;
const ENTRY_LENGTH = 12;
const s15 = (b, o) => (be32(b, o) | 0) / 65536;

/** Where the parts of a profile start: name -> place. A damaged profile can claim billions of them. */
function partsOf(profile) {
  const first = HEADER_LENGTH + 4;
  const room = Math.floor((profile.length - first) / ENTRY_LENGTH);
  const count = Math.min(be32(profile, HEADER_LENGTH), room);
  const parts = new Map();
  for (let index = 0; index < count; index++) {
    const entry = first + index * ENTRY_LENGTH;
    parts.set(ascii(profile, entry, 4), be32(profile, entry + 4));
  }
  return parts;
}

/** A colour as three numbers, or null */
function colourAt(profile, at) {
  if (at === undefined || at + 20 > profile.length) return null;
  return [8, 12, 16].map(offset => s15(profile, at + offset));
}

/** A curve that is written as a list of values between 0 and 65535 */
function listedCurve(profile, at) {
  const count = be32(profile, at + 8);
  const first = at + 12;
  if (first + count * 2 > profile.length) return null; // damaged: it would turn light colours black
  if (!count) return x => x;
  if (count === 1) {
    const gamma = be16(profile, first) / 256;
    return x => x ** gamma;
  }
  return x => {
    const place = x * (count - 1);
    const index = Math.min(count - 2, Math.floor(place));
    const rest = place - index;
    const low = be16(profile, first + index * 2);
    const high = be16(profile, first + index * 2 + 2);
    return (low * (1 - rest) + high * rest) / 65535;
  };
}

const NUMBERS_IN_FORMULA = [1, 3, 4, 5, 7];

/** A curve that is written as the numbers of one of five formulas */
function formulaCurve(profile, at) {
  const kind = be16(profile, at + 8);
  const count = NUMBERS_IN_FORMULA[kind];
  if (!count || at + 12 + count * 4 > profile.length) return null;
  const numbers = Array.from({ length: count }, (_, index) => s15(profile, at + 12 + index * 4));
  const [g, a, b, c, d, e, f] = numbers;
  return [
    x => x ** g,
    x => (x >= -b / a ? (a * x + b) ** g : 0),
    x => (x >= -b / a ? (a * x + b) ** g + c : c),
    x => (x >= d ? (a * x + b) ** g : c * x),
    x => (x >= d ? (a * x + b) ** g + e : c * x + f),
  ][kind];
}

function curveAt(profile, at) {
  if (at === undefined || at + 12 > profile.length) return null;
  const kind = ascii(profile, at, 4);
  if (kind === 'curv') return listedCurve(profile, at);
  if (kind === 'para') return formulaCurve(profile, at);
  return null;
}

/**
 * The colour space, and for profiles that can be converted here the three colours (m) and the three curves (c).
 * null: not a profile.
 */
export function parse(bytes) {
  if (!bytes || bytes.length < HEADER_LENGTH + 4 || ascii(bytes, 36, 4) !== 'acsp') return null;
  const space = ascii(bytes, 16, 4);
  const parts = partsOf(bytes);
  const m = ['rXYZ', 'gXYZ', 'bXYZ'].map(name => colourAt(bytes, parts.get(name)));
  const c = ['rTRC', 'gTRC', 'bTRC'].map(name => curveAt(bytes, parts.get(name)));
  const isSimple = space === 'RGB ' && !parts.has('A2B0') && m.every(Boolean) && c.every(Boolean);
  return isSimple ? { space, m, c } : { space };
}
const inv3 = m => {
  const [a, b, c, d, e, f, g, h, i] = m,
    A = e * i - f * h,
    B = f * g - d * i,
    C = d * h - e * g,
    D = a * A + b * B + c * C;
  return [
    A,
    c * h - b * i,
    b * f - c * e,
    B,
    a * i - c * g,
    c * d - a * f,
    C,
    b * g - a * h,
    a * e - b * d,
  ].map(x => x / D);
};
const SRGB_D50 = [
  0.4360747, 0.3850649, 0.1430804, 0.2225045, 0.7168786, 0.0606169, 0.0139322, 0.0971045, 0.7141733,
];
export const P3_D50 = [
  [0.51512, 0.2412, -0.00105],
  [0.29198, 0.69225, 0.04189],
  [0.1571, 0.06657, 0.78407],
];
export const srgbToLin = x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4),
  linToSrgb = x => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
/** 3x3 matrix source-linear -> sRGB-linear; null when the profile already is sRGB (no work, no rounding loss) */
export function toSrgbTransform(profile) {
  const p = profile;
  if (!p?.m) return null;
  const M = [
      p.m[0][0],
      p.m[1][0],
      p.m[2][0],
      p.m[0][1],
      p.m[1][1],
      p.m[2][1],
      p.m[0][2],
      p.m[1][2],
      p.m[2][2],
    ],
    I = inv3(SRGB_D50),
    R = [];
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      R.push(I[r * 3] * M[c] + I[r * 3 + 1] * M[3 + c] + I[r * 3 + 2] * M[6 + c]);
  const same =
    R.every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 0.004) &&
    [0.1, 0.3, 0.6, 0.9].every(x => p.c.every(f => Math.abs(f(x) - srgbToLin(x)) < 0.003));
  return same ? null : R;
}
export function convertToSrgb(rgba, icc) {
  const p = icc?.m ? icc : parse(icc),
    R = toSrgbTransform(p);
  if (!R) return { converted: false, unsupported: !!icc && !p?.m };
  const L = p.c.map(f => Float32Array.from({ length: 256 }, (_, i) => f(i / 255))),
    N = 8191,
    G = Uint8ClampedArray.from({ length: N + 1 }, (_, i) => Math.round(linToSrgb(i / N) * 255));
  const g = v => G[v <= 0 ? 0 : v >= 1 ? N : (v * N + 0.5) | 0];
  let clipped = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = L[0][rgba[i]],
      q = L[1][rgba[i + 1]],
      b = L[2][rgba[i + 2]],
      x = R[0] * r + R[1] * q + R[2] * b,
      y = R[3] * r + R[4] * q + R[5] * b,
      z = R[6] * r + R[7] * q + R[8] * b;
    if (x < -0.02 || y < -0.02 || z < -0.02 || x > 1.02 || y > 1.02 || z > 1.02) clipped++;
    rgba[i] = g(x);
    rgba[i + 1] = g(y);
    rgba[i + 2] = g(z);
  }
  return { converted: true, clipped };
}
export const displayP3 = { m: P3_D50, c: [srgbToLin, srgbToLin, srgbToLin] };
