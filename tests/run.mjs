// Runs the browser tests, several at a time, and shows what failed.
//   node tests/run.mjs                                 everything, in Chromium, Firefox and WebKit
//   node tests/run.mjs --browser webkit --only pdf     one browser, jobs with "pdf" in their name
//   node tests/run.mjs --app page.html --jobs 2        another build, fewer jobs at a time
// Every folder lists its jobs in jobs.mjs. The sample files are made once and kept in tests/.samples.
// Results and logs go to tests/.out. PYTHON and PLAYWRIGHT name other copies of the two.
import { spawn } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const MINUTES = 5; // a job that takes longer hangs
const MEMORY_PER_JOB = 2.5e9; // a browser that works on large files

const HERE = import.meta.dirname;
const { values: args } = parseArgs({
  options: {
    app: { type: 'string', default: join(HERE, '..', 'dist', 'fixthatdoc.html') },
    browser: { type: 'string', default: 'chromium,firefox,webkit' },
    only: { type: 'string', default: '' },
    jobs: { type: 'string' },
    samples: { type: 'string', default: join(HERE, '.samples') },
    out: { type: 'string', default: join(HERE, '.out') },
    help: { type: 'boolean' },
  },
});
if (args.help) {
  const lines = readFileSync(import.meta.filename, 'utf8').split('\n');
  const about = lines.slice(
    0,
    lines.findIndex(line => !line.startsWith('//')),
  );
  console.log(about.map(line => line.slice(3)).join('\n'));
  process.exit();
}
const app = resolve(args.app);
const out = resolve(args.out);
const python = process.env.PYTHON || 'python3';
const atOnce =
  Number(args.jobs) ||
  Math.max(1, Math.min(availableParallelism() - 1, Math.floor(totalmem() / MEMORY_PER_JOB)));

if (!existsSync(app)) {
  console.error(app + ' does not exist. Run "npm run build" first.');
  process.exit(2);
}

/** Runs one command. Its output goes to the log. Resolves to true when it succeeded. */
function run([program, ...options], folder, log) {
  return new Promise(done => {
    const child = spawn(program, options, { cwd: folder });
    const timer = setTimeout(() => {
      log.write('Stopped after ' + MINUTES + ' minutes\n');
      child.kill();
    }, MINUTES * 60000);
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.on('error', error => {
      log.write(program + ': ' + error.message + '\n');
      done(false);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (signal) log.write(program + ' was ended by ' + signal + '\n');
      done(code === 0);
    });
  });
}

/** Runs the commands of a job one after the other, up to the first that fails. */
async function runJob({ name, folder, commands, results }) {
  rmSync(results, { recursive: true, force: true });
  mkdirSync(results, { recursive: true });
  const logFile = join(out, 'logs', name.replaceAll(/[^\w-]+/g, '-') + '.log');
  const log = createWriteStream(logFile);
  const start = performance.now();
  let passed = true;
  for (const command of commands) passed &&= await run(command, folder, log);
  await new Promise(done => log.end(done));
  const seconds = Math.round((performance.now() - start) / 1000);
  console.log((passed ? 'ok    ' : 'FAIL  ') + name + ' (' + seconds + ' s)');
  return { name, passed, logFile };
}

/** Runs all jobs, a few at a time. */
async function runAll(jobs) {
  const waiting = [...jobs];
  const finished = [];
  const worker = async () => {
    while (waiting.length) finished.push(await runJob(waiting.shift()));
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  return finished;
}

/** Shows the end of the logs of what failed and stops. */
function report(finished) {
  const failed = finished.filter(job => !job.passed);
  for (const { name, logFile } of failed) {
    const lines = readFileSync(logFile, 'utf8').trimEnd().split('\n');
    console.log('\n' + name + ', the end of ' + logFile + ':\n' + lines.slice(-25).join('\n'));
  }
  console.log('\n' + finished.length + ' jobs, ' + failed.length + ' failed');
  if (failed.length) process.exit(1);
}

mkdirSync(join(out, 'logs'), { recursive: true });
const sampleJobs = [];
const testJobs = [];
const suites = readdirSync(HERE).filter(name => existsSync(join(HERE, name, 'jobs.mjs')));
for (const suite of suites) {
  const folder = join(HERE, suite);
  const samples = join(resolve(args.samples), suite);
  const { default: describe } = await import('./' + suite + '/jobs.mjs');
  for (const browser of args.browser.split(',')) {
    const { jobs } = describe({ browser });
    for (const [title, commands] of Object.entries(jobs)) {
      const name = browser + ' ' + suite + ': ' + title;
      if (!name.includes(args.only)) continue;
      const results = join(out, suite, browser, title.replaceAll(/\W+/g, '-'));
      testJobs.push({
        name,
        folder,
        results,
        commands: commands.map(([script, ...more]) =>
          script.endsWith('.py')
            ? [python, '-I', script, samples, results, ...more]
            : [process.execPath, script, browser, app, samples, results, ...more],
        ),
      });
    }
  }
  const { makeSamples } = describe({});
  if (makeSamples && !existsSync(samples) && testJobs.some(job => job.folder === folder)) {
    const results = samples + '.unfinished'; // renamed at the end, so that half a set is never used
    sampleJobs.push({
      name: 'samples for ' + suite,
      folder,
      results,
      commands: makeSamples.map(([script, ...more]) => [python, '-I', script, results, ...more]),
      finish: () => renameSync(results, samples),
    });
  }
}
if (!testJobs.length) {
  console.error('No job has "' + args.only + '" in its name.');
  process.exit(2);
}
const made = await runAll(sampleJobs);
if (made.some(job => !job.passed)) report(made);
for (const { finish } of sampleJobs) finish();
report(await runAll(testJobs));
