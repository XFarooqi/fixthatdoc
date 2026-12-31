// Makes pictures smaller. Each new pixel is a weighted mean of the pixels around its place, first along the rows, then along the
// columns. The weights are the usual bicubic ones, stretched with the picture.

/** Safari 16.4 cuts fractions off where a list of bytes should round them. */
const whole = value => (value + 0.5) | 0;

/** How much a pixel counts at a distance from the new one, in widths of a new pixel. */
function weight(distance) {
  const x = Math.abs(distance);
  if (x < 1) return (1.5 * x - 2.5) * x * x + 1;
  if (x < 2) return ((-0.5 * x + 2.5) * x - 4) * x + 2;
  return 0;
}

/** For each of the new pixels in a line: { first, weights }, the first old pixel that counts and the weights from there on. */
function mixesFor(oldLength, newLength) {
  const scale = oldLength / newLength;
  const reach = 2 * Math.max(1, scale);
  return Array.from({ length: newLength }, (_, place) => {
    const middle = (place + 0.5) * scale;
    const first = Math.max(0, Math.floor(middle - reach));
    const end = Math.min(oldLength, Math.ceil(middle + reach));
    const weights = Float32Array.from({ length: end - first }, (_, i) =>
      weight((first + i + 0.5 - middle) / Math.max(1, scale)),
    );
    const sum = weights.reduce((total, one) => total + one, 0);
    return { first, weights: weights.map(one => one / sum) };
  });
}

function resampleRows(samples, { width, height, count }, newWidth) {
  const mixes = mixesFor(width, newWidth);
  const result = new Uint8ClampedArray(newWidth * height * count);
  let to = 0;
  for (let y = 0; y < height; y++)
    for (const { first, weights } of mixes) {
      const start = (y * width + first) * count;
      for (let i = 0; i < count; i++) {
        let sum = 0;
        for (let k = 0, at = start + i; k < weights.length; k++, at += count)
          sum += samples[at] * weights[k];
        result[to++] = whole(sum);
      }
    }
  return result;
}

function resampleColumns(samples, { width, height, count }, newHeight) {
  const length = width * count;
  const result = new Uint8ClampedArray(length * newHeight);
  const row = new Float32Array(length);
  for (const [y, { first, weights }] of mixesFor(height, newHeight).entries()) {
    row.fill(0);
    for (const [k, share] of weights.entries()) {
      const start = (first + k) * length;
      for (let x = 0; x < length; x++) row[x] += samples[start + x] * share;
    }
    for (let x = 0; x < length; x++) result[y * length + x] = whole(row[x]);
  }
  return result;
}

/** The samples of a picture in another size. `count` is how many numbers each pixel has. */
export function resample(samples, { width, height, count }, newWidth, newHeight) {
  let result = samples;
  if (newWidth !== width) result = resampleRows(result, { width, height, count }, newWidth);
  if (newHeight !== height)
    result = resampleColumns(result, { width: newWidth, height, count }, newHeight);
  return new Uint8Array(result.buffer, result.byteOffset, result.length);
}
