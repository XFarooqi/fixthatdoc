// qpdf 12.2 (WASM): final writer, repair, encryption, and a canvas-free JPEG codec.
import createQpdf from '@neslinesli93/qpdf-wasm/dist/qpdf.js';

let compiled = null,
  wasmBytes = null;
export function setQpdfWasm(bytes) {
  wasmBytes = bytes;
}
export const qpdfAvailable = () => typeof WebAssembly === 'object' && (wasmBytes || compiled);

/** A fresh instance per job: WASM memory never shrinks, so big jobs must be able to throw theirs away. (~5 ms) */
export async function newQpdf() {
  if (!compiled) {
    compiled = await WebAssembly.compile(wasmBytes);
    wasmBytes = null;
  }
  const log = [];
  const m = await createQpdf({
    noInitialRun: true,
    thisProgram: 'qpdf',
    print: s => log.push(s),
    printErr: s => log.push(s),
    wasmModule: compiled, // honoured through build/plugins.mjs patchQpdf
  });
  return {
    fs: m.FS,
    log,
    /** qpdf exit codes: 0 ok, 2 error, 3 ok with warnings (this is what a repaired file returns). */
    run(args) {
      log.length = 0;
      let code;
      try {
        code = m.callMain(args);
      } catch (e) {
        if (typeof e?.status !== 'number') throw e;
        code = e.status;
      }
      if (code !== 0 && code !== 3) {
        const err = new Error(log.join('\n') || 'qpdf exit ' + code);
        err.code = code;
        throw err;
      }
      return { code, warnings: code === 3 ? log.slice() : [] };
    },
    write: (p, b) => m.FS.writeFile(p, b),
    read: p => m.FS.readFile(p),
    rm: p => {
      try {
        m.FS.unlink(p);
      } catch {
        // It was never written.
      }
    },
    size: p => m.FS.stat(p).size,
  };
}
export async function qpdfRun(input, args, { extra } = {}) {
  const q = await newQpdf();
  q.write('/in.pdf', input);
  if (extra) for (const [p, b] of Object.entries(extra)) q.write(p, b);
  const r = q.run([...args.map(a => (a === '@in' ? '/in.pdf' : a === '@out' ? '/out.pdf' : a))]);
  return { ...r, bytes: args.includes('@out') ? q.read('/out.pdf') : null, log: q.log.slice() };
}

// ---------------------------------------------------------------- one-image PDF used as codec container
const enc = new TextEncoder();
function miniPdf(dict, data) {
  const parts = [],
    off = [];
  let n = 0;
  const w = b => {
    if (typeof b === 'string') b = enc.encode(b);
    parts.push(b);
    n += b.length;
  };
  const obj = (i, s) => {
    off[i] = n;
    w(`${i} 0 obj\n${s}\nendobj\n`);
  };
  w('%PDF-1.7\n');
  obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
  obj(3, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]/Resources<</XObject<</I 4 0 R>>>>>>');
  off[4] = n;
  w(`4 0 obj\n<</Type/XObject/Subtype/Image${dict}/Length ${data.length}>>\nstream\n`);
  w(data);
  w('\nendstream\nendobj\n');
  const x = n;
  w(
    'xref\n0 5\n0000000000 65535 f \n' +
      [1, 2, 3, 4].map(i => String(off[i]).padStart(10, '0') + ' 00000 n \n').join('') +
      `trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`,
  );
  const out = new Uint8Array(n);
  let p = 0;
  for (const b of parts) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}
const DEV = { 1: '/DeviceGray', 3: '/DeviceRGB', 4: '/DeviceCMYK' };

/** Any filter chain qpdf knows (Flate/LZW/ASCII85/RunLength + predictors + DCT) -> raw samples exactly as the PDF defines them. */
export function decodeSamples(q, { width, height, bpc, comps, filter, parms }, data) {
  q.write(
    '/k.pdf',
    miniPdf(
      `/Width ${width}/Height ${height}/BitsPerComponent ${bpc}/ColorSpace${DEV[comps] || '/DeviceGray'}` +
        (filter ? `/Filter ${filter}` : '') +
        (parms ? `/DecodeParms ${parms}` : ''),
      data,
    ),
  );
  q.run([
    '--json-output',
    '--json-stream-data=file',
    '--json-stream-prefix=/dd',
    '--decode-level=all',
    '--json-object=4',
    '/k.pdf',
    '/k.json',
  ]);
  const j = JSON.parse(q.fs.readFile('/k.json', { encoding: 'utf8' })),
    s = j.qpdf[1]['obj:4 0 R'].stream;
  const raw = q.read(s.datafile);
  q.rm(s.datafile);
  q.rm('/k.pdf');
  q.rm('/k.json');
  if (s.dict['/Filter']) throw new Error('undecodable filter ' + s.dict['/Filter']);
  return raw;
}
/** Raw 8-bit samples (1, 3 or 4 components) -> JPEG. Components are stored as they are, so any PDF colour space survives. */
export function encodeJpeg(q, raw, width, height, comps, quality) {
  q.write(
    '/r.pdf',
    miniPdf(`/Width ${width}/Height ${height}/BitsPerComponent 8/ColorSpace${DEV[comps]}`, raw),
  );
  q.run([
    '--optimize-images',
    '--jpeg-quality=' + Math.round(quality),
    '--oi-min-width=0',
    '--oi-min-height=0',
    '--oi-min-area=0',
    '--object-streams=disable',
    '--compress-streams=n',
    '/r.pdf',
    '/j.pdf',
  ]);
  const b = q.read('/j.pdf');
  q.rm('/r.pdf');
  q.rm('/j.pdf');
  // our own container, uncompressed objects: find the image dictionary and cut the stream out by its /Length
  const head = new TextDecoder('latin1').decode(b.subarray(0, Math.min(b.length, 4096)));
  const i = head.indexOf('/DCTDecode');
  if (i < 0) return null; // qpdf refused: JPEG was not smaller than raw
  const objStart = head.lastIndexOf(' obj', i),
    st = head.indexOf('stream\n', i) + 7;
  const len = +/\/Length (\d+)/.exec(head.slice(objStart, st))[1];
  return b.slice(st, st + len);
}
