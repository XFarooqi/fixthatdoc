// Runs tools without clicking: every case calls DC.run in the page, with files and options, and saves what comes
// back, so that Python scripts can judge it with other programs. results.py reads what is saved here.
//   node tests/lib/cases.mjs <browser> <app.html> <samples folder> <results folder> <table>[:<words in the name>]
//
// A table is a module, for example cases/cards.mjs. Its path starts at the current folder. That is the folder of
// the suite when tests/run.mjs starts the job. It exports a list of
//   name        what must be right. Results go to a folder with this name
//   tool        the id of the tool
//   files       names of sample files
//   options     what differs from the defaults of the tool. { $file: 0 } stands for the first extra file
//   extraFiles  samples that only the options use, such as a logo
//   passwords   what the user types when asked, one after the other
//   skipForm    true when the options would not get past the form, to see that the tool itself refuses them
//   notes       expressions that must each match a note to the user
//   never       expressions that no note may match
//   silent      true when there must be no note
//   error       the refusal that the user must get instead of a result
//   mayRefuse   a refusal that is right as well, for files that only some browsers can open
//   count       number of result files, 1 when it is not given
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appUrl, browserName, part, playwright, results, samples, watch } from './browser.mjs';

const SECONDS = 45; // a case that takes longer hangs

async function loadCases() {
  const [table, words = ''] = part.split(':');
  const { default: all } = await import(pathToFileURL(resolve(table)));
  const names = all.map(({ name }) => name);
  const double = names.find((name, index) => names.indexOf(name) !== index);
  if (double) throw new Error(`Two cases are called "${double}".`);
  const cases = all.filter(({ name }) => name.includes(words));
  if (!cases.length) throw new Error(`No case in ${table} has "${words}" in its name.`);
  return cases;
}

/** Runs in the page: a tool on the chosen files. Everything after the first files is for the options. */
async function runInPage({ tool: id, options, passwords, skipForm, fileCount }) {
  const chosen = [...document.getElementById('test-files').files];
  const tool = DC.tools.get(id);
  const withFiles = value => {
    if (Array.isArray(value)) return value.map(withFiles);
    if (!value || typeof value !== 'object') return value;
    if ('$file' in value) return chosen[fileCount + value.$file];
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withFiles(item)]));
  };
  // Base64 is the quickest way out of a browser.
  const inBase64 = blob =>
    new Promise((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result.split(',')[1]);
      reader.onerror = () => fail(reader.error);
      reader.readAsDataURL(blob);
    });
  const ctx = DC.makeCtx({ askPassword: async () => passwords.shift() ?? null });
  try {
    const given = withFiles(options);
    if (!skipForm) DC.checkOptions(tool, { ...DC.defaults(tool), ...given });
    const files = [];
    for (const { name, note, blob } of await DC.run(id, chosen.slice(0, fileCount), given, ctx))
      files.push({ name, note, type: blob.type, base64: await inBase64(blob) });
    return { files, notes: ctx.notes };
  } catch (error) {
    const isRefusal = error instanceof DC.UserError;
    return { files: [], notes: ctx.notes, error: error.message, isRefusal, stack: error.stack };
  }
}

const browser = await playwright[browserName].launch();
let page;
let problemsOnPage;

async function openPage() {
  const context = await browser.newContext({ offline: true });
  page = await context.newPage();
  problemsOnPage = watch(page);
  await page.goto(appUrl);
  await page.waitForFunction(() => window.DC?.ready);
  await page.evaluate(() =>
    document.body.append(DC.el('input', { type: 'file', multiple: true, id: 'test-files' })),
  );
}

/** Runs one case. A page that hangs or crashes is an outcome too, and the next case gets a new page. */
async function runCase({ tool, files, extraFiles = [], options = {}, passwords = [], skipForm }) {
  const paths = [...files, ...extraFiles].map(name => join(samples, name));
  await page.setInputFiles('#test-files', paths);
  const lost = error => ({ files: [], notes: [], error, isPageLost: true });
  let timer;
  const hangs = new Promise(done => {
    timer = setTimeout(done, SECONDS * 1000, lost(`no answer after ${SECONDS} seconds`));
  });
  const given = { tool, options, passwords, skipForm, fileCount: files.length };
  const answer = page.evaluate(runInPage, given).catch(error => lost(error.message));
  const outcome = await Promise.race([answer, hangs]);
  clearTimeout(timer);
  return outcome;
}

/** What is wrong with a refusal or a failure, as a list of sentences. */
function problemsWithError(test, { error, isRefusal, stack = '' }) {
  if (!isRefusal) return [`${error}\n${stack}`.trim()];
  const expected = [test.error, test.mayRefuse].some(reason => reason?.test(error));
  return expected ? [] : ['refused: ' + error];
}

/** Everything that is not as the case says, as sentences. */
function problemsOf(test, outcome) {
  if (outcome.error) return problemsWithError(test, outcome);
  const { files, notes } = outcome;
  const { notes: expected = [], never = [], silent, count = 1 } = test;
  const problems = [];
  if (test.error) problems.push('it should have been refused');
  for (const note of expected)
    if (!notes.some(text => note.test(text)))
      problems.push(`no note matches ${note}, only: ${JSON.stringify(notes)}`);
  for (const note of never)
    for (const text of notes.filter(text => note.test(text)))
      problems.push('a note that is not true: ' + text);
  if (silent && notes.length) problems.push('unexpected notes: ' + JSON.stringify(notes));
  if (files.length !== count) problems.push(`${files.length} files instead of ${count}`);
  return problems;
}

/**
 * Errors on the page since the last call. Firefox itself reports damaged pictures, which is right there, and damaged XML,
 * sometimes only during the next case.
 */
function newProblemsOnPage({ error, mayRefuse }) {
  const isExpected = text =>
    text.includes('XML Parsing Error') ||
    ((error || mayRefuse) && text.includes('Image corrupt or truncated'));
  return problemsOnPage.splice(0).filter(text => !isExpected(text));
}

/** Writes the result files, and what else the checks may want to know about them. */
function save(folder, { files, ...outcome }) {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (const { name, base64 } of files) writeFileSync(join(folder, name), base64, 'base64');
  const facts = files.map(({ name, note, type }) => ({ name, note, type }));
  writeFileSync(join(folder, 'result.json'), JSON.stringify({ ...outcome, files: facts }, null, 1));
}

const cases = await loadCases();
let failed = 0;
await openPage();
for (const test of cases) {
  const start = performance.now();
  const outcome = await runCase(test);
  const time = Math.round(performance.now() - start) + ' ms';
  const problems = [...problemsOf(test, outcome), ...newProblemsOnPage(test)];
  save(join(results, test.name), outcome);
  if (problems.length) {
    failed++;
    console.log(`FAIL  ${test.name}\n      ${problems.join('\n      ').slice(0, 1500)}`);
  } else console.log(`ok    ${test.name} (${time})`);
  if (outcome.isPageLost) {
    page.context().close(); // not awaited, because a page that hangs does not answer
    await openPage();
  }
}
await browser.close();
console.log(`${cases.length} cases in ${browserName}, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
