// The content of a data: address, for example of a picture that stands inside an HTML file.

/**
 * The bytes of a data: address, or null when it is broken. Like browsers, it takes a % that does not begin a code as it is, where
 * decodeURIComponent would throw.
 */
export function bytesOf(content, isBase64) {
  const bytes = new TextEncoder().encode(content);
  let length = 0;
  for (let at = 0; at < bytes.length; at++) {
    const code = bytes[at] === 0x25 ? String.fromCharCode(bytes[at + 1], bytes[at + 2]) : '';
    const isCode = /^[0-9a-f]{2}$/i.test(code);
    bytes[length++] = isCode ? parseInt(code, 16) : bytes[at];
    if (isCode) at += 2;
  }
  const decoded = bytes.subarray(0, length);
  if (!isBase64) return decoded;
  try {
    const text = new TextDecoder('latin1').decode(decoded).replace(/\s/g, '');
    return Uint8Array.from(atob(text), letter => letter.charCodeAt(0));
  } catch {
    return null;
  }
}
