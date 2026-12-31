// The texts that a string of a PDF can stand for.

/**
 * The texts that a string can stand for. The rules allow three ways to store them, but files also hold UTF-8
 * without its mark and UTF-16 the other way round.
 */
export function textsOf(value) {
  const bytes = value.asBytes();
  return [...new Set([value.decodeText(), ...decoded(bytes)])];
}

/** All readings of some bytes that make sense as text. */
export function decoded(bytes) {
  const texts = [];
  const add = (encoding, isStrict) => {
    try {
      texts.push(new TextDecoder(encoding, { fatal: isStrict }).decode(bytes));
    } catch {
      // not a text of this kind
    }
  };
  if (bytes.some(byte => byte > 127)) add('utf-8', true);
  if (bytes.length > 3 && bytes.length % 2 === 0) {
    const zeros = [0, 0];
    bytes.forEach((byte, i) => (zeros[i % 2] += byte === 0 || byte === 6 ? 1 : 0)); // 6: Arabic letters
    const isWide = Math.max(...zeros) * 4 > bytes.length;
    if (isWide || (bytes[0] === 0xff && bytes[1] === 0xfe)) add('utf-16le', false);
    if (isWide) texts.push(bigEndian(bytes));
  }
  return texts;
}

function bigEndian(bytes) {
  let text = '';
  for (let i = 0; i + 1 < bytes.length; i += 2)
    text += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  return text;
}
