// What pdf.js takes for granted but does not bring along for older browsers. Without these no PDF can
// be opened in Chrome before 119, Firefox before 122 and Safari before 17.4. They are added to both
// parts of pdf.js, the one on the page and the one in the worker.
const missing = {
  withResolvers: [
    Promise,
    function () {
      let resolve;
      let reject;
      const promise = new this((onResult, onError) => {
        resolve = onResult;
        reject = onError;
      });
      return { promise, resolve, reject };
    },
  ],
  // The real one also empties the old buffer. pdf.js never looks at that one again.
  transferToFixedLength: [
    ArrayBuffer.prototype,
    function (length = this.byteLength) {
      const copy = new Uint8Array(length);
      copy.set(new Uint8Array(this, 0, Math.min(length, this.byteLength)));
      return copy.buffer;
    },
  ],
  toSpliced: [
    Array.prototype,
    function (...change) {
      const copy = [...this];
      copy.splice(...change);
      return copy;
    },
  ],
};

for (const [name, [owner, value]] of Object.entries(missing))
  if (!owner[name])
    Object.defineProperty(owner, name, { value, writable: true, configurable: true });
