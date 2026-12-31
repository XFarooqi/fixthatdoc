// CSV text <-> rows. SheetJS can read CSV too, but it drops leading zeros and guesses dates.

/** In this order: when two of them fit equally well, the comma is only the comma of a number or a sentence. */
const SEPARATORS = ['\t', ';', '|', ','];
/** The separator is found from the start of the text. */
const LOOK_AT = 60000;
const LINES_TO_LOOK_AT = 30;

/** Cuts a text into rows. Quotation marks only count at the start of a field, and not at all with `keepQuotes`. */
function cut(text, separator, keepQuotes = false) {
  const rows = [];
  let row = [];
  let field = '';
  let isQuoted = false;
  let hadQuotes = false;
  const endField = () => {
    row.push(field);
    field = '';
    hadQuotes = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const isLineEndOfWindows = char === '\r' && text[i + 1] === '\n';
    if (isQuoted) {
      if (char !== '"') field += isLineEndOfWindows ? '' : char;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else isQuoted = false;
    } else if (char === '"' && !field && !hadQuotes && !keepQuotes) {
      isQuoted = true;
      hadQuotes = true;
    } else if (char === separator) endField();
    else if (char === '\n' || char === '\r') {
      if (isLineEndOfWindows) i++;
      endRow();
    } else field += char;
  }
  if (field || row.length || hadQuotes) endRow();
  return { rows, isOpen: isQuoted };
}

/** How often a separator stands in each of the first lines, outside of quotation marks. */
function countPerLine(text, separator) {
  const counts = [];
  let count = 0;
  let isQuoted = false;
  for (const char of text) {
    if (char === '"') isQuoted = !isQuoted;
    else if (isQuoted) continue;
    else if (char === separator) count++;
    else if (char === '\n') {
      counts.push(count);
      count = 0;
      if (counts.length > LINES_TO_LOOK_AT) break;
    }
  }
  if (count || !counts.length) counts.push(count);
  return counts;
}

/** The separator that cuts most lines into the same number of fields. */
function findSeparator(text) {
  let best = { score: 0, separator: ',' };
  for (const separator of SEPARATORS) {
    const counts = countPerLine(text.slice(0, LOOK_AT), separator);
    const used = counts.filter(Boolean).sort((a, b) => a - b);
    if (!used.length) continue;
    const usual = used[used.length >> 1];
    const share = used.filter(count => count === usual).length / counts.length;
    // "Bolt;1,5;2,5;3,5" has more commas than semicolons, in every line. They are not what cuts it.
    const isInEveryLine = share === 1 && separator !== ',';
    const score = share * 100 + (isInEveryLine ? 3 : Math.min(usual, 20) / 10);
    if (score > best.score) best = { score, separator };
  }
  return best.separator;
}

/** The rows of a CSV text: { rows, separator, badQuotes }. The separator is found when none is given. */
export function parseCsv(text, wanted) {
  let body = text.replace(/^\uFEFF/, '');
  const [firstLine, named] = /^sep=(.)\r?\n/i.exec(body) ?? [];
  if (firstLine) body = body.slice(firstLine.length);
  const separator = wanted || named || findSeparator(body);
  const first = cut(body, separator);
  // A quotation mark that is never closed would swallow the rest of the file.
  const badQuotes = first.isOpen;
  const { rows } = badQuotes ? cut(body, separator, true) : first;
  while (rows.length && rows.at(-1).every(field => !field.trim())) rows.pop();
  return { rows, separator, badQuotes };
}

function csvField(value, separator) {
  if (value == null) return '';
  const text = typeof value === 'boolean' ? String(value).toUpperCase() : String(value);
  const needsQuotes = text.includes(separator) || /["\r\n]|^\s|\s$/.test(text);
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

export function rowsToCsv(rows, separator = ',') {
  const lines = rows.map(row => row.map(value => csvField(value, separator)).join(separator));
  return lines.join('\r\n') + '\r\n';
}
