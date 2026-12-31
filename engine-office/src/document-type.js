// Takes the document type (DOCTYPE) out of XML before the browser reads it.

/** What can stand in front of the document type: spaces, the XML declaration and comments. */
const PROLOG = /^(?:\s|<\?[^]*?\?>|<!--[^]*?-->)*/;
const DOCUMENT_TYPE = /^<!DOCTYPE[^>[]*(\[[^\]]*\])?[^>]*>/i;

/** A document type can define a word that stands for a billion others. No Office program needs one. */
export function withoutDocumentType(text) {
  const [prolog] = PROLOG.exec(text);
  const rest = text.slice(prolog.length);
  return DOCUMENT_TYPE.test(rest) ? prolog + rest.replace(DOCUMENT_TYPE, '') : text;
}
