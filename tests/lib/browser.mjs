// Opens the built page in a real browser, from a file, the way people use it. Every browser test is
// started the same way, by tests/run.mjs or by hand:
//   node tests/pdf/some-test.mjs <browser> <app.html> <samples folder> <results folder> [part]
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
export const playwright = require(process.env.PLAYWRIGHT || 'playwright');

export const [
  browserName = 'chromium',
  appFile = 'dist/fixthatdoc.html',
  samples,
  results,
  part = '',
] = process.argv.slice(2);
export const appUrl = pathToFileURL(resolve(appFile)).href;

/**
 * Runs named checks, each in a page of its own, and exits with 1 when one of them failed. With a part
 * on the command line, only checks with that in their name run.
 * check(name, async ({ page, problems }) => …, contextOptions)
 */
export async function suite(define) {
  const all = [];
  define((name, run, options) => all.push({ name, run, options }));
  const checks = all.filter(check => check.name.includes(part));
  if (!checks.length) throw new Error('No check has "' + part + '" in its name.');
  const browser = await playwright[browserName].launch();
  let failed = 0;
  for (const { name, run, options } of checks) {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 800 },
      ...options,
    });
    const page = await context.newPage();
    const problems = watch(page);
    page.setDefaultTimeout(15000);
    const start = performance.now();
    try {
      await page.goto(appUrl);
      await page.waitForFunction(() => window.DC?.ready);
      await run({ page, problems, context, url: appUrl, browserName });
      if (problems.length) throw new Error('on the page: ' + problems.join(' | '));
      console.log('ok    ' + name + ' (' + Math.round(performance.now() - start) + ' ms)');
    } catch (error) {
      failed++;
      console.log('FAIL  ' + name + '\n      ' + String(error.stack || error).slice(0, 900));
    }
    await context.close();
  }
  await browser.close();
  console.log(checks.length + ' checks in ' + browserName + ', ' + failed + ' failed');
  process.exitCode = failed ? 1 : 0;
}

/** Collects errors, blocked requests and any attempt to reach the network. */
export function watch(page) {
  const problems = [];
  page.on('pageerror', error => problems.push('error: ' + error.message));
  page.on('console', message => {
    if (message.type() === 'error') problems.push('console: ' + message.text());
  });
  page.on('request', request => {
    if (!/^(file|blob|data|about):/.test(request.url())) problems.push('request: ' + request.url());
  });
  return problems;
}
