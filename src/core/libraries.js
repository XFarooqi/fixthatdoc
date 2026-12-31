'use strict';
// Embedded libraries. The build stores each one as Brotli data in a script block of its own, written
// as base64. It is unpacked when a tool first needs it, so opening the page stays quick. The blocks are
// the last part of the file: the page is drawn and can be used while the browser still reads them.
const DC = window.DC;
const { BrotliDecode } = window; // vendor/page/brotli-decode.js, placed in the page by the build

function fromBase64(text) {
  const binary = atob(text.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const allRead = new Promise(resolve => {
  if (document.readyState !== 'loading') resolve();
  else document.addEventListener('DOMContentLoaded', resolve, { once: true });
});

async function unpack(name) {
  await allRead; // before that, a block can be there with only a part of its text
  if (!document.getElementById('complete'))
    throw new DC.UserError('This copy of FixThatDoc is not complete. Download it again.');
  const block = document.getElementById('lib-' + name);
  if (!block) throw new Error('Missing embedded library: ' + name);
  const packed = fromBase64(block.textContent);
  const bytes = BrotliDecode(new Int8Array(packed.buffer));
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
}

const unpacked = new Map(); // name -> WeakRef, so the memory is freed when nothing uses it any more
const unpacking = new Map(); // name -> promise, only while it runs, so that a failure can be repeated

async function unpackOnce(name) {
  try {
    const bytes = await unpack(name);
    unpacked.set(name, new WeakRef(bytes));
    return bytes;
  } finally {
    unpacking.delete(name);
  }
}

/** The bytes of a library. They are shared: do not change them or transfer them to a worker. */
DC.libBytes = async name => {
  const bytes = unpacked.get(name)?.deref();
  if (bytes) return bytes;
  if (!unpacking.has(name)) unpacking.set(name, unpackOnce(name));
  return unpacking.get(name);
};

/** An address for a library that a worker or an import can load. The caller releases it. */
DC.libUrl = async (name, type = 'text/javascript') =>
  URL.createObjectURL(new Blob([await DC.libBytes(name)], { type }));

const started = new Map(); // name -> promise

/** Runs a classic script library, once. After a failure it can be tried again. */
DC.script = name => {
  if (!started.has(name))
    started.set(
      name,
      startScript(name).catch(error => {
        started.delete(name);
        throw error;
      }),
    );
  return started.get(name);
};

async function startScript(name) {
  const url = await DC.libUrl(name);
  try {
    await new Promise((resolve, reject) => {
      const script = DC.el('script', { src: url });
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not start library: ' + name));
      document.head.append(script);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
