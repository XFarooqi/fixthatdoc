// JSON <-> rows of a sheet.

/** A text in quotes, or a number. */
const TOKENS = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g;

/** JSON.parse rounds whole numbers with more than 15 digits, for example those of bank cards. As text they keep all digits. */
function parse(json) {
  return JSON.parse(
    json.replace(TOKENS, token => (/^-?\d{16,}$/.test(token) ? `"${token}"` : token)),
  );
}

/** One JSON value, or one on each line (JSON Lines). */
function readJson(json) {
  const text = json.replace(/^\uFEFF/, '');
  try {
    return parse(text);
  } catch (error) {
    const lines = text.split(/\r?\n/).filter(line => line.trim());
    try {
      if (lines.length > 1) return lines.map(parse);
    } catch {
      // It is not JSON Lines either. The first error says more.
    }
    throw Object.assign(new Error(error.message), { code: 'json' });
  }
}

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const cellOf = value => {
  if (value == null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : value;
};

/** { address: { city } } becomes the column "address.city". */
function flatten(record, prefix = '', fields = new Map()) {
  for (const [key, value] of Object.entries(record)) {
    if (isRecord(value) && Object.keys(value).length) flatten(value, `${prefix}${key}.`, fields);
    else fields.set(prefix + key, cellOf(value));
  }
  return fields;
}

function toRows(value) {
  const list = Array.isArray(value) ? value : [value];
  if (list.length && list.every(Array.isArray)) return list.map(row => row.map(cellOf));
  const records = list.map(item =>
    item && typeof item === 'object' ? flatten(item) : new Map([['value', cellOf(item)]]),
  );
  const names = [...new Set(records.flatMap(record => [...record.keys()]))];
  return [names, ...records.map(record => names.map(name => record.get(name) ?? ''))];
}

/** JSON as sheets [{ name, rows }]: a list of records, a list of lists, or an object of such lists with one sheet each. */
export function jsonToRows(json) {
  const value = readJson(json);
  const lists = isRecord(value) ? Object.entries(value) : [];
  const isListOfObjects = list =>
    Array.isArray(list) && list.length && list.every(item => item && typeof item === 'object');
  if (lists.length && lists.every(([, list]) => isListOfObjects(list)))
    return lists.map(([name, list]) => ({ name, rows: toRows(list) }));
  return [{ name: 'Data', rows: toRows(value) }];
}

const isFilled = value => value !== null && value !== '';
const filledIn = row => row.filter(isFilled).length;

/** Column names that are all different. Empty ones become column_1, column_2. */
function uniqueNames(row) {
  const used = new Set();
  return row.map((value, place) => {
    const base = isFilled(value) ? String(value) : `column_${place + 1}`;
    let name = base;
    for (let count = 2; used.has(name); count++) name = `${base}_${count}`;
    used.add(name);
    return name;
  });
}

/**
 * Rows as records: { list, header, skipped }. The names come from the first row that is about as full as the others, so a
 * title above the table is skipped. `header` is the number of that row, -1 when there is none.
 */
export function rowsToRecords(rows) {
  const filled = rows.filter(filledIn);
  if (filled.length < 2) return { list: filled, header: -1, skipped: 0 };
  const most = Math.max(...filled.slice(0, 20).map(filledIn));
  const place = Math.max(
    0,
    filled.findIndex(row => filledIn(row) >= most * 0.6),
  );
  const names = uniqueNames(filled[place]);
  const toRecord = row => Object.fromEntries(names.map((name, i) => [name, row[i] ?? null]));
  return {
    list: filled.slice(place + 1).map(toRecord),
    header: rows.indexOf(filled[place]),
    skipped: place,
  };
}
