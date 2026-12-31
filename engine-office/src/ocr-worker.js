/* global TesseractCore */

/**
 * The worker of the text recognition. It answers { id, kind: 'start' or 'read', … } with { id, result } or { id, error }, and
 * with { id, progress } from 0 to 100 meanwhile. It gets there as text, behind the library that defines TesseractCore, so
 * nothing from outside this function can be used in it.
 */
export function serve() {
  const STAY_AWAKE = 200; // milliseconds
  const NEURAL_NETWORK = 1; // the only engine for which the language data is made
  const IMAGE = '/input'; // where SetImageFile looks for it
  const FAILED = 1;
  let core;
  let reader;
  let current; // the number of the job that runs

  async function start({ wasm, langs }) {
    core = await TesseractCore({
      wasmBinary: wasm,
      TesseractProgress: progress => self.postMessage({ id: current, progress }),
      print() {},
      printErr() {},
    });
    for (const { code, data } of langs) core.FS.writeFile(`${code}.traineddata`, data);
    reader = new core.TessBaseAPI();
    const codes = langs.map(({ code }) => code).join('+');
    if (reader.Init(null, codes, NEURAL_NETWORK) === -1)
      throw new Error('the language data does not fit');
  }

  function read({ image, psm, vars }) {
    core.FS.writeFile(IMAGE, image);
    reader.SetPageSegMode(psm);
    for (const [name, value] of Object.entries(vars)) reader.SetVariable(name, value);
    if (reader.SetImageFile(1, 0) === FAILED) throw new Error('the image could not be read');
    reader.Recognize(null);
    const result = { table: reader.GetTSVText(0), conf: reader.MeanTextConf() };
    core.FS.unlink(IMAGE);
    return result;
  }

  const jobs = { start, read };

  self.onmessage = async ({ data: job }) => {
    current = job.id;
    // WebKit 17.0 sometimes sleeps on when a WASM part is ready, and the page would wait for ever. Any timer wakes it.
    const timer = setInterval(() => {}, STAY_AWAKE);
    const answer = { id: job.id };
    try {
      answer.result = await jobs[job.kind](job);
    } catch (error) {
      answer.error = String(error?.message || error);
    }
    clearInterval(timer);
    self.postMessage(answer);
  };
}
