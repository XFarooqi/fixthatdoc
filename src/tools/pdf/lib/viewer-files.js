'use strict';
// pdf.js loads character maps, fonts, colour profiles and codecs from a server. Here it gets them from this page: its
// requests go to an address that does not exist and are answered from the packed libraries.
const DC = window.DC;
const P = (DC.pdf ||= {});

P.VFS = 'https://vfs.invalid/'; // never requested: a made-up address the pdf.js worker asks us for

function installVfs(scope, preload, ask, VFS) {
  // self-contained: also turned into text for the worker
  const name = u => {
    u = String(u);
    return u.startsWith(VFS) ? u.slice(VFS.length) : null;
  };
  const realFetch = scope.fetch;
  const RealXHR = scope.XMLHttpRequest;
  const isWorker = typeof scope.document === 'undefined';
  scope.fetch = async (u, o) => {
    const n = name((u && u.url) || u);
    if (n === null) {
      if (isWorker) throw new TypeError(`network disabled: ${u}`);
      return realFetch.call(scope, u, o);
    }
    const b = preload.get(n) || (await ask(n));
    return b
      ? new Response(b)
      : new Response(null, { status: 404, statusText: `not included: ${n}` });
  };
  scope.XMLHttpRequest = function () {
    let n = null;
    const real = isWorker ? null : new RealXHR();
    const x = {
      responseType: '',
      status: 0,
      response: null,
      open(m, u) {
        n = name(u);
        if (n === null) throw new Error(`network disabled: ${u}`);
      },
      send() {
        const b = preload.get(n);
        x.status = b ? 200 : 404;
        x.response = b ? b.slice().buffer : null;
      },
    };
    return real && !preload.size ? real : x;
  };
}
P.installVfs = installVfs;

P.PRELUDE = `(()=>{const VFS=${JSON.stringify(P.VFS)};const pre=new Map(),wait=new Map();let id=0;
self.addEventListener('message',e=>{const d=e.data;if(d&&d.__vfs){for(const[k,v]of d.__vfs)pre.set(k,v);e.stopImmediatePropagation()}
else if(d&&d.__vfsId){wait.get(d.__vfsId)(d.bytes);wait.delete(d.__vfsId);e.stopImmediatePropagation()}});
const ask=n=>new Promise(r=>{wait.set(++id,r);self.postMessage({__vfsAsk:n,id})});
(${P.installVfs.toString()})(self,pre,ask,VFS)})();\n`;

const DIRS = {
  'cmaps/': 'pdfjs-cmaps',
  'fonts/': 'pdfjs-fonts',
  'wasm/': 'pdfjs-wasm',
  'iccs/': 'pdfjs-wasm',
};

async function packed(lib, file) {
  const b = await DC.libBytes(lib);
  const n = new DataView(b.buffer, b.byteOffset).getUint32(0, true);
  const idx =
    packed[lib] || (packed[lib] = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))));
  const e = idx[file];
  return e ? b.slice(4 + n + e[0], 4 + n + e[0] + e[1]) : null;
}

P.vfsRead = async n => {
  const dir = Object.keys(DIRS).find(d => n.startsWith(d));
  try {
    return dir ? await packed(DIRS[dir], n.slice(dir.length)) : null;
  } catch {
    return null;
  }
};
