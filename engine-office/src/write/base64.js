const AT_ONCE = 32768; // a function cannot take many more arguments

/** Bytes as Base64, for pictures inside a text file. */
export function toBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64(); // not in older browsers
  let letters = '';
  for (let at = 0; at < bytes.length; at += AT_ONCE)
    letters += String.fromCharCode(...bytes.subarray(at, at + AT_ONCE));
  return btoa(letters);
}
