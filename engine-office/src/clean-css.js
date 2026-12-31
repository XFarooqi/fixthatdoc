// Takes the addresses out of the styles of a document, so that they cannot load anything.

/** "u\72l(" is another way to write "url(". Other escapes, such as those for quotation marks, stay. */
const withPlainLetters = css =>
  css.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|\s)?|([^0-9a-f\n]))/gi, (escape, hex, sign) => {
    const letter = hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : sign;
    return /^[a-z-]$/i.test(letter) ? letter : escape;
  });

/** Styles without addresses. Only pictures that are written into the document stay. */
export const cleanCss = css =>
  withPlainLetters(css)
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\((?!\s*['"]?data:image\/)[^)]*\)?/gi, 'none')
    // These also take an address without "url". The browser ignores a style with an unknown function.
    .replace(/(?:-webkit-)?(?:image-set|cross-fade|\bimage|\bsrc)\(/gi, 'removed(')
    .replace(/expression\s*\(|-moz-binding|behavior\s*:/gi, '');
