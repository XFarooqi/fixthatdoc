'use strict';
// pdf.js, which shows PDF files.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

let viewer;

P.pdfjs = () =>
  viewer ||
  (viewer = (async () => {
    await DC.script('pdfjs');
    const lib = window.pdfjsLib;
    const preload = new Map();
    let worker;
    for (const n of ['wasm/qcms_bg.wasm', 'iccs/CGATS001Compat-v2-micro.icc']) {
      const b = await P.vfsRead(n);
      if (b) preload.set(n, b);
    }
    try {
      const port = await P.blobWorker(P.PRELUDE, await DC.libBytes('pdfjs-worker'));
      port.addEventListener('message', async e => {
        if (e.data && e.data.__vfsAsk)
          port.postMessage({ __vfsId: e.data.id, bytes: await P.vfsRead(e.data.__vfsAsk) });
      });
      port.postMessage({ __vfs: [...preload] });
      worker = new lib.PDFWorker({ port, verbosity: 0 }); // one shared worker that closing a document does not end
    } catch (e) {
      console.warn('pdf.js runs on the page:', e.message);
      P.installVfs(window, preload, P.vfsRead, P.VFS);
      await DC.script('pdfjs-worker');
    }
    return { lib, worker };
  })().catch(e => {
    viewer = null;
    throw e;
  }));

/** A pdf.js document. Keeps its own copy of the bytes. Damaged files are repaired for viewing. */
P.view = async (bytes, { own = false, repair = true, fontInfo = false } = {}) => {
  const { lib, worker } = await P.pdfjs();
  const keep = own && repair ? bytes.slice() : bytes;
  const task = lib.getDocument({
    data: own ? bytes : bytes.slice(),
    worker,
    useWorkerFetch: true,
    cMapUrl: `${P.VFS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${P.VFS}fonts/`,
    wasmUrl: `${P.VFS}wasm/`,
    iccUrl: `${P.VFS}iccs/`,
    isEvalSupported: false,
    enableXfa: false,
    useSystemFonts: false,
    fontExtraProperties: fontInfo,
    verbosity: 0,
  });
  try {
    return await task.promise;
  } catch (e) {
    if (e.name === 'PasswordException')
      throw new UserError('This PDF is locked. Unlock it with its password first.');
    if (!repair) throw new UserError('This PDF is too damaged to be shown.');
    let r;
    try {
      r = await P.engine('repair', { bytes: keep });
    } catch {
      throw new UserError('This PDF is damaged and could not be opened.');
    }
    return P.view(r.bytes, { own: true, repair: false, fontInfo });
  }
};

P.close = doc => {
  if (doc) doc.loadingTask.destroy().catch(() => {});
};

/** A page by its number from 0. */
async function getPage(doc, i) {
  try {
    return await doc.getPage(i + 1);
  } catch (error) {
    console.warn(error);
    throw new UserError(
      `Page ${i + 1} of this PDF is damaged and cannot be shown. Try the Repair PDF tool.`,
    );
  }
}
P.getPage = getPage;
