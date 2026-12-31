'use strict';
// Handing results to the user, one by one or as a ZIP file.
const DC = window.DC;

const KEEP_ADDRESS_MS = 60000; // Safari reads the address some time after the click

DC.save = (blob, name) => {
  const url = URL.createObjectURL(blob);
  const link = DC.el('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), KEEP_ADDRESS_MS);
};

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

const READ_BYTES = 4 * 1048576;

/** CRC-32, read piece by piece so that a large result does not have to fit into memory twice. */
async function crc32(blob) {
  let crc = 0xffffffff;
  for (let start = 0; start < blob.size; start += READ_BYTES) {
    const bytes = new Uint8Array(await blob.slice(start, start + READ_BYTES).arrayBuffer());
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return ~crc >>> 0;
}

/** Little-endian numbers in a row, given as [bytes, value] pairs. */
function numbers(...fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [bytes]) => sum + bytes, 0)));
  let at = 0;
  for (const [bytes, value] of fields) {
    if (bytes === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += bytes;
  }
  return view.buffer;
}

function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

const VERSION = 20; // 2.0, the oldest version with folders
const UTF8_NAMES = 0x800;
const STORED = 0; // results are already compressed formats
const ZIP_LIMIT_BYTES = 0xfffffff0;
const ZIP_LIMIT_FILES = 65000;
const HEADER_BYTES = 600; // at most, for one file: both headers with a name of 255 bytes

/** The results in groups that fit into one ZIP file each. */
DC.zipGroups = results => {
  const groups = [];
  let bytes = Infinity; // so that the first result starts a group
  for (const result of results) {
    const size = result.blob.size + HEADER_BYTES;
    if (bytes + size > ZIP_LIMIT_BYTES || groups.at(-1).length === ZIP_LIMIT_FILES) {
      groups.push([]);
      bytes = 0;
    }
    groups.at(-1).push(result);
    bytes += size;
  }
  return groups;
};

/** A ZIP file of results. Names are made unique. */
DC.zip = async results => {
  if (DC.zipGroups(results).length > 1)
    throw new DC.UserError('These results are too large for one ZIP file. Save them one by one.');
  const parts = [];
  const directory = [];
  const { time, day } = dosTime(new Date());
  let offset = 0;
  for (const { name, blob } of DC.uniqueNames(results)) {
    const nameBytes = new TextEncoder().encode(name);
    const shared = [
      [2, VERSION],
      [2, UTF8_NAMES],
      [2, STORED],
      [2, time],
      [2, day],
      [4, await crc32(blob)],
      [4, blob.size],
      [4, blob.size],
      [2, nameBytes.length],
      [2, 0], // extra field
    ];
    const place = [
      [2, 0], // comment
      [2, 0], // disk
      [2, 0], // internal attributes
      [4, 0], // external attributes
      [4, offset],
    ];
    const header = numbers([4, 0x04034b50], ...shared);
    parts.push(header, nameBytes, blob);
    directory.push(numbers([4, 0x02014b50], [2, VERSION], ...shared, ...place), nameBytes);
    offset += header.byteLength + nameBytes.length + blob.size;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.byteLength, 0);
  const end = numbers(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, results.length],
    [2, results.length],
    [4, directorySize],
    [4, offset],
    [2, 0],
  );
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
};
