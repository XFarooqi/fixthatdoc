// Document properties. They are stored twice, in the Info dictionary and as XMP, and both are kept in step.
import { N, streamBytes, PDFDict, PDFArray, PDFStream, PDFString, PDFHexString } from './doc.js';
import { stream } from './overlay.js';
const KEYS = {
    title: 'Title',
    author: 'Author',
    subject: 'Subject',
    keywords: 'Keywords',
    creator: 'Creator',
    producer: 'Producer',
  },
  str = v => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : null);
const info = doc => {
  const i = doc.context.trailerInfo.Info;
  const d = i && doc.context.lookup(i);
  return d instanceof PDFDict ? d : null;
};
export function readMeta(doc) {
  const d = info(doc),
    r = {};
  for (const [k, K] of Object.entries(KEYS)) r[k] = d ? str(d.lookup(N(K))) || '' : '';
  r.created = d ? str(d.lookup(N('CreationDate'))) || '' : '';
  r.modified = d ? str(d.lookup(N('ModDate'))) || '' : '';
  r.other = d
    ? d
        .keys()
        .map(k => k.decodeText())
        .filter(
          k =>
            !Object.values(KEYS).includes(k) && !['CreationDate', 'ModDate', 'Trapped'].includes(k),
        )
    : [];
  r.xmp = doc.catalog.lookup(N('Metadata')) instanceof PDFStream;
  const nm = doc.catalog.lookup(N('Names'));
  let files = 0;
  const walk = (n, k = 0) => {
    if (!(n instanceof PDFDict) || k > 20) return;
    const a = n.lookup(N('Names')),
      c = n.lookup(N('Kids'));
    if (a instanceof PDFArray) files += a.size() >> 1;
    if (c instanceof PDFArray) for (let i = 0; i < c.size(); i++) walk(c.lookup(i), k + 1);
  };
  if (nm instanceof PDFDict) walk(nm.lookup(N('EmbeddedFiles')));
  r.files = files;
  return r;
}
const pdfDate = t => {
  const p = n => String(n).padStart(2, '0');
  return `D:${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}Z`;
};
const isoDate = s => {
  const m = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(Z|[+-]\d\d'?\d\d)?/.exec(s || '');
  if (!m) return null;
  const z = !m[7] || m[7] === 'Z' ? 'Z' : m[7].replace("'", '').replace(/(\d\d)(\d\d)$/, '$1:$2');
  return `${m[1]}-${m[2] || '01'}-${m[3] || '01'}T${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}${z}`;
};
const x = s =>
  String(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
/** set: { title, author, subject, keywords, creator, producer } (empty text removes). clear: drop everything, everywhere. */
export function writeMeta(doc, { set = {}, clear = false, touch = true } = {}) {
  const ctx = doc.context,
    old = doc.catalog.lookup(N('Metadata')),
    xmp =
      old instanceof PDFStream
        ? new TextDecoder().decode(streamBytes(old) || new Uint8Array())
        : '';
  if (clear) {
    if (ctx.trailerInfo.Info) {
      ctx.delete(ctx.trailerInfo.Info);
      delete ctx.trailerInfo.Info;
    }
    for (const [, o] of ctx.enumerateIndirectObjects()) {
      const d = o instanceof PDFStream ? o.dict : o;
      if (d instanceof PDFDict)
        for (const k of ['Metadata', 'PieceInfo', 'LastModified']) if (d.get(N(k))) d.delete(N(k));
    }
    if (!Object.values(set).some(Boolean)) return;
  }
  let d = info(doc);
  if (!d) {
    d = ctx.obj({});
    ctx.trailerInfo.Info = ctx.register(d);
  }
  for (const [k, v] of Object.entries(set)) {
    const K = KEYS[k];
    if (!K || v == null) continue;
    if (v === '') d.delete(N(K));
    else d.set(N(K), PDFHexString.fromText(String(v)));
  }
  if (touch && !clear) d.set(N('ModDate'), PDFString.of(pdfDate(new Date())));
  if (!xmp || clear) return;
  const m = readMeta(doc),
    part = /<pdfaid:part>(\d)<|pdfaid:part="(\d)"/.exec(xmp),
    conf = /<pdfaid:conformance>(\w)<|pdfaid:conformance="(\w)"/.exec(xmp),
    alt = (t, v) =>
      v
        ? `<dc:${t}><rdf:Alt><rdf:li xml:lang="x-default">${x(v)}</rdf:li></rdf:Alt></dc:${t}>`
        : '',
    c = isoDate(m.created),
    md = isoDate(m.modified);
  const body =
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">' +
    alt('title', m.title) +
    alt('description', m.subject) +
    (m.author
      ? `<dc:creator><rdf:Seq><rdf:li>${x(m.author)}</rdf:li></rdf:Seq></dc:creator>`
      : '') +
    (m.keywords ? `<pdf:Keywords>${x(m.keywords)}</pdf:Keywords>` : '') +
    (m.producer ? `<pdf:Producer>${x(m.producer)}</pdf:Producer>` : '') +
    (m.creator ? `<xmp:CreatorTool>${x(m.creator)}</xmp:CreatorTool>` : '') +
    (c ? `<xmp:CreateDate>${c}</xmp:CreateDate>` : '') +
    (md ? `<xmp:ModifyDate>${md}</xmp:ModifyDate>` : '') +
    (part ? `<pdfaid:part>${part[1] || part[2]}</pdfaid:part>` : '') +
    (conf ? `<pdfaid:conformance>${conf[1] || conf[2]}</pdfaid:conformance>` : '') +
    '</rdf:Description></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>';
  doc.catalog.set(
    N('Metadata'),
    stream(doc, new TextEncoder().encode(body), { Type: 'Metadata', Subtype: 'XML' }),
  );
}
