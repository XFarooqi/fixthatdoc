// Prepares the picture of a page for text recognition: grey, without grain, evenly lit, strong enough in contrast, level.
// A picture is { width, height, data } with one byte for each pixel, 0 is black.

const RADIANS = Math.PI / 180;

/** The colours of a canvas (RGBA) as a grey picture. */
function greyPicture({ width, height, data: colours }) {
  const data = new Uint8Array(width * height);
  for (let from = 0, to = 0; to < data.length; from += 4, to++)
    data[to] = (colours[from] * 77 + colours[from + 1] * 151 + colours[from + 2] * 28) >> 8;
  return { width, height, data };
}

/**
 * Grain of the scanner or camera: the usual difference between a spot and those at a distance from it. Edges of letters do not
 * count. After smoothing only spots further apart still show the grain.
 */
function grainOf({ width, height, data }, distance = 1) {
  const down = distance * width;
  let sum = 0;
  let count = 0;
  for (let y = distance; y < height - distance; y += 7)
    for (let x = distance + (y % 5); x < width - distance; x += 5) {
      const at = y * width + x;
      const around = data[at - distance] + data[at + distance] + data[at - down] + data[at + down];
      const difference = Math.abs(data[at] - around / 4);
      if (difference < 40) {
        sum += difference;
        count++;
      }
    }
  return count ? sum / count : 0;
}

function smoothed({ width, height, data }) {
  const result = new Uint8Array(data);
  for (let y = 1; y < height - 1; y++)
    for (let at = y * width + 1, end = y * width + width - 1; at < end; at++) {
      const up = at - width;
      const down = at + width;
      const sides = data[at - 1] + data[at + 1] + data[up] + data[down];
      const corners = data[up - 1] + data[up + 1] + data[down - 1] + data[down + 1];
      result[at] = (4 * data[at] + 2 * sides + corners + 8) >> 4;
    }
  return { width, height, data: result };
}

/** Each cell of a grid from itself and the cells around it. */
function fromNeighbours({ columns, rows, cells }, combine) {
  const result = new Float32Array(cells.length);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const near = [];
      for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++)
        for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++)
          near.push(cells[r * columns + c]);
      result[row * columns + column] = combine(near);
    }
  return { columns, rows, cells: result };
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

/** The brightness of the paper on a coarse grid. A shadow changes it, print does not. */
function paperOf({ width, height, data }) {
  const size = Math.max(16, Math.round(Math.max(width, height) / 80));
  const columns = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const cells = new Float32Array(columns * rows);
  const counts = new Uint32Array(256);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      counts.fill(0);
      let total = 0;
      for (let y = row * size; y < Math.min(height, (row + 1) * size); y += 2)
        for (let x = column * size; x < Math.min(width, (column + 1) * size); x += 2) {
          counts[data[y * width + x]]++;
          total++;
        }
      let level = 255;
      for (let seen = counts[255]; level > 0 && seen < total * 0.2; seen += counts[level]) level--;
      cells[row * columns + column] = level;
    }
  // A cell full of ink or picture is darker than the paper: take the brightest neighbour, then smooth.
  let grid = fromNeighbours({ columns, rows, cells }, near => Math.max(...near));
  grid = fromNeighbours(fromNeighbours(grid, mean), mean);
  return { ...grid, size };
}

const EVEN_PAPER = 245; // not 255, so that the grain can also be lighter than the paper

/** The picture as if the light had been the same everywhere: divided by the brightness of the paper around each spot. */
function evenlyLit({ width, height, data }, { columns, rows, cells, size }) {
  const result = new Uint8Array(data.length);
  for (let y = 0, at = 0; y < height; y++) {
    const gridY = Math.min(rows - 1, Math.max(0, y / size - 0.5));
    const upper = Math.floor(gridY) * columns;
    const lower = Math.min(rows - 1, Math.floor(gridY) + 1) * columns;
    const down = gridY - Math.floor(gridY);
    for (let x = 0; x < width; x++, at++) {
      const gridX = Math.min(columns - 1, Math.max(0, x / size - 0.5));
      const left = Math.floor(gridX);
      const right = Math.min(columns - 1, left + 1);
      const across = gridX - left;
      const paper =
        (cells[upper + left] * (1 - across) + cells[upper + right] * across) * (1 - down) +
        (cells[lower + left] * (1 - across) + cells[lower + right] * across) * down;
      result[at] = Math.min(255, (data[at] * EVEN_PAPER) / Math.max(40, paper));
    }
  }
  return { width, height, data: result };
}

const THREE_LETTERS = 0.0002; // of the area of a page

/** The brightness of the paper and of the darkest print. `isPale`: there is print, but hardly darker than the paper. */
function tonesOf({ data }, grain) {
  const counts = new Uint32Array(256);
  for (const value of data) counts[value]++;
  const paper = counts.indexOf(Math.max(...counts));
  let ink = 0;
  for (let seen = counts[0]; seen < data.length * THREE_LETTERS; seen += counts[ink]) ink++;
  // The darkest spots of an empty page are only grain, and stronger contrast would turn it into letters.
  const isPrint = paper - ink > 7 * grain + 3;
  return { paper, ink, grain, isPale: isPrint && paper - ink < 90 };
}

/**
 * Pale print becomes black, and the grain of the paper plain white. On a page with little print the recogniser would take the
 * grain for the print and find no letter at all.
 */
function withContrast({ width, height, data }, { paper, ink, grain, isPale }, isUneven) {
  const black = isPale ? ink : 0;
  const farBelowPaper = paper - (paper - black) * 0.15;
  // Light grey print on clean paper must not become white.
  const white = isUneven || isPale ? farBelowPaper : Math.max(farBelowPaper, paper - 5 * grain);
  const scale = 255 / (white - black);
  const tones = Uint8Array.from({ length: 256 }, (_, value) =>
    Math.min(255, Math.max(0, (value - black) * scale)),
  );
  return { width, height, data: data.map(value => tones[value]) };
}

const GRID = 1000; // cells along the long side, enough to tell neighbouring lines of small print apart

/** The picture on a coarse grid. A cell covers `step` pixels each way. `tone`: its brightness from 0 to 1, `dark`: 1 if there is print. */
export function darkGrid({ width, height, data }) {
  const step = Math.max(1, Math.round(Math.max(width, height) / GRID));
  const columns = Math.floor(width / step);
  const rows = Math.floor(height / step);
  const tone = new Float32Array(columns * rows);
  for (let y = 0; y < rows * step; y++)
    for (let x = 0; x < columns * step; x++)
      tone[Math.floor(y / step) * columns + Math.floor(x / step)] +=
        data[y * width + x] / (255 * step * step);
  const dark = Uint8Array.from(tone, value => (value < 0.7 ? 1 : 0));
  return { step, columns, rows, tone, dark };
}

/** The edges of all dark spots, seen from the centre. The inside of a dark area does not tell how the page lies. */
function marksOf({ columns, rows, dark }) {
  const across = [];
  const down = [];
  for (let row = 1; row < rows - 1; row++)
    for (let column = 1; column < columns - 1; column++) {
      const at = row * columns + column;
      const isInside = dark[at - 1] && dark[at + 1] && dark[at - columns] && dark[at + columns];
      if (!dark[at] || isInside) continue;
      across.push(column - columns / 2);
      down.push(row - rows / 2);
    }
  return { across: Float32Array.from(across), down: Float32Array.from(down) };
}

/**
 * How clearly the marks fall into rows if the lines of the page have this slope: full rows next to empty ones give a high
 * number. `fan`: by how much the slope grows from one row to the next, as in a photo that was taken from the side.
 */
function rowContrast(across, down, slope, fan = 0) {
  const counts = new Uint32Array(4 * GRID);
  for (let i = 0; i < across.length; i++) {
    const row = (down[i] - across[i] * slope) / (1 + across[i] * fan);
    counts[Math.round(row) + 2 * GRID]++;
  }
  let sum = 0;
  for (let i = 1; i < counts.length; i++) sum += (counts[i] - counts[i - 1]) ** 2;
  return sum;
}

function best(candidates, score) {
  let winner = { score: -1 };
  for (const value of candidates) {
    const points = score(value);
    if (points > winner.score) winner = { value, score: points };
  }
  return winner;
}

/** The part of the page from the first to the last lines, 0 to 1. The outer tenths do not count. */
function spanOf(down, rows) {
  const sorted = [...down].sort((a, b) => a - b);
  const at = share => sorted[Math.floor(share * sorted.length)];
  return (at(0.9) - at(0.1)) / rows;
}

/** Every pair of a number from each of the two lists. */
const pairs = (first, second) => first.flatMap(a => second.map(b => [a, b]));
/** The numbers from `reach` below the centre to `reach` above it. */
const around = (center, reach, step) =>
  Array.from({ length: Math.round((2 * reach) / step) + 1 }, (_, i) => center - reach + i * step);

/**
 * How the lines of a page lie: `tilt` in degrees and `slope` at the centre, and `fan`, by how much the slope grows with each
 * pixel further down. Level lines give 0, and so does a page with too little print to tell.
 */
export function layOf(picture) {
  const level = { tilt: 0, slope: 0, fan: 0 };
  const grid = darkGrid(picture);
  const { across, down } = marksOf(grid);
  if (across.length < 300) return level;
  // Text that runs upwards or downwards forms columns instead of rows, but has the same tilt.
  const byTilt = degrees => {
    const slope = Math.tan(degrees * RADIANS);
    return rowContrast(across, down, slope) + rowContrast(down, across, -slope);
  };
  const coarse = best(around(0, 45, 0.5), byTilt).value;
  const tilt = best(around(coarse, 0.5, 0.05), byTilt).value;

  const slope = Math.tan(tilt * RADIANS);
  const evenly = Math.abs(tilt) < 0.3 ? level : { tilt, slope, fan: 0 };
  // A few lines close together do not show whether they run apart.
  if (spanOf(down, grid.rows) < 0.2) return evenly;
  const byFan = ([steeper, fan]) => rowContrast(across, down, slope + steeper, fan / GRID);
  const [steeper, fan] = best(pairs(around(0, 0.06, 0.01), around(0, 0.3, 0.01)), byFan).value;
  const fanned = best(pairs(around(steeper, 0.01, 0.002), around(fan, 0.01, 0.002)), byFan);
  if (fanned.score < 1.15 * byFan([0, 0])) return evenly;
  const exact = slope + fanned.value[0];
  return {
    tilt: Math.atan(exact) / RADIANS,
    slope: exact,
    fan: fanned.value[1] / GRID / grid.step,
  };
}

/**
 * The picture with level lines. Each row of the result follows one line of the page through the old picture.
 * `toSource`: where a point of the new picture was in the old one.
 */
export function straightened(picture, { slope, fan }) {
  const { width, height, data } = picture;
  if (!slope && !fan) return { picture, toSource: (x, y) => [x, y] };
  const cos = Math.cos(Math.atan(slope));
  const middleX = width / 2;
  const middleY = height / 2;

  // Seen from the centre. A line of the page crosses the vertical middle at `crossing` and has its own angle there.
  const rowAt = v => {
    const crossing = v / cos;
    const angle = Math.atan(slope + fan * crossing);
    return { crossing, start: v * slope, dx: Math.cos(angle), dy: Math.sin(angle) };
  };
  const corners = pairs([-middleX, middleX], [-middleY, middleY]).map(([x, y]) => {
    const crossing = (y - x * slope) / (1 + x * fan);
    const row = rowAt(crossing * cos);
    return [x / row.dx + row.start, crossing * cos];
  });
  const left = Math.floor(Math.min(...corners.map(([u]) => u)));
  const top = Math.floor(Math.min(...corners.map(([, v]) => v)));
  const newWidth = Math.ceil(Math.max(...corners.map(([u]) => u))) - left;
  const newHeight = Math.ceil(Math.max(...corners.map(([, v]) => v))) - top;

  const result = new Uint8Array(newWidth * newHeight).fill(255);
  for (let row = 0, at = 0; row < newHeight; row++) {
    const { crossing, start, dx, dy } = rowAt(row + top);
    let x = middleX + (left - start) * dx;
    let y = middleY + crossing + (left - start) * dy;
    for (let column = 0; column < newWidth; column++, at++, x += dx, y += dy) {
      if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) continue;
      const column0 = Math.floor(x);
      const row0 = Math.floor(y);
      const right = x - column0;
      const lower = y - row0;
      const from = row0 * width + column0;
      const upperTone = data[from] * (1 - right) + data[from + 1] * right;
      const lowerTone = data[from + width] * (1 - right) + data[from + width + 1] * right;
      result[at] = upperTone * (1 - lower) + lowerTone * lower;
    }
  }
  return {
    picture: { width: newWidth, height: newHeight, data: result },
    toSource(x, y) {
      const { crossing, start, dx, dy } = rowAt(y + top);
      const along = x + left - start;
      return [middleX + along * dx, middleY + crossing + along * dy];
    },
  };
}

/**
 * Clears the lines that run in one direction. A line is longer than `longest`, at most `thickest` wide, and may have gaps of
 * `gap` pixels. `next` is the step from one pixel of a line to the following one, `side` the step to the pixel beside it.
 */
function clearLines(source, result, { starts, length, next, side, longest, thickest, gap }) {
  const isDark = at => source[at] < 170;
  // A scanned line is never quite level, so it may go on in the next row.
  const goesOn = at => isDark(at) || isDark(at - side) || isDark(at + side);
  const isThin = at => {
    let width = 1;
    for (const direction of [side, -side])
      for (let i = 1; i <= thickest && isDark(at + i * direction); i++) width++;
    return width <= thickest;
  };
  for (const start of starts)
    for (let from = 0; from < length; from++) {
      let to = from;
      for (let i = from; i < length && i <= to + gap; i++) if (goesOn(start + i * next)) to = i + 1;
      const quarter = (to - from) >> 2;
      // Where a letter stands on the line, the line looks thick.
      const thinPlaces = [1, 2, 3].filter(i => isThin(start + (from + i * quarter) * next));
      if (to - from > longest && thinPlaces.length > 1)
        for (let i = from; i < to; i++) result[start + i * next] = 255;
      from = to;
    }
}

/**
 * The picture without the lines of tables and boxes. In a form they stand so close to the digits that the recogniser takes
 * them for a part of the digits. `letter`: height of a letter in pixels.
 */
export function withoutLines({ width, height, data }, letter) {
  const result = new Uint8Array(data);
  const thickest = Math.max(3, letter * 0.3);
  clearLines(data, result, {
    starts: Array.from({ length: height }, (_, row) => row * width),
    length: width,
    next: 1,
    side: width,
    longest: letter * 1.7,
    thickest,
    gap: 0, // the feet of neighbouring letters nearly touch
  });
  clearLines(data, result, {
    starts: Array.from({ length: width }, (_, column) => column),
    length: height,
    next: width,
    side: 1,
    longest: letter * 1.35,
    thickest,
    gap: 3, // a pale line is often broken
  });
  return { width, height, data: result };
}

/** A picture as a PGM file, which the recogniser reads without any loss. */
export function toPgm({ width, height, data }) {
  const head = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
  const file = new Uint8Array(head.length + data.length);
  file.set(head);
  file.set(data, head.length);
  return file;
}

/** The picture of a page made ready for recognition, with `lay` (see layOf) and `toSource` (see straightened). */
export function prepared(canvasPixels) {
  let picture = greyPicture(canvasPixels);
  const isGrainy = grainOf(picture) > 4;
  if (isGrainy) picture = smoothed(smoothed(picture));
  const grain = grainOf(picture, 4);
  const paper = paperOf(picture);
  const sorted = [...paper.cells].sort((a, b) => a - b);
  const darkest = sorted[Math.floor(sorted.length * 0.05)];
  const brightest = sorted[Math.floor(sorted.length * 0.95)];
  const isUneven = (brightest - darkest > 24 || isGrainy) && darkest > 40;
  if (isUneven) picture = evenlyLit(picture, paper);
  const tones = tonesOf(picture, grain);
  // More contrast for pale print also makes the grain stronger.
  if (tones.isPale && !isGrainy) picture = smoothed(smoothed(picture));
  picture = withContrast(picture, tones, isUneven);
  const lay = layOf(picture);
  return { ...straightened(picture, lay), lay };
}
