'use strict';
// Working through many picture files: several at once, with one progress bar, and one bad file spoils nothing.
const DC = window.DC;
const I = (DC.img ||= {});

/** How many pixels a file has. Infinity for animations and for files that do not tell. */
async function pixelsIn(source) {
  const header = await I.headerOf(source);
  return (!header?.animated && header?.width * header?.height) || Infinity;
}

/** Runs work(index) for 0 to count - 1, several at once as long as their pixels stay within the limit. */
async function inParallel(count, pixelsOf, work) {
  const running = new Set();
  let pixels = 0;
  for (let index = 0; index < count; index++) {
    const needed = Math.min(await pixelsOf(index), I.MAX_PIXELS_AT_ONCE);
    while (running.size >= I.MAX_AT_ONCE || pixels + needed > I.MAX_PIXELS_AT_ONCE)
      await Promise.race(running);
    pixels += needed;
    const task = work(index).finally(() => {
      running.delete(task);
      pixels -= needed;
    });
    running.add(task);
  }
  await Promise.all(running);
}

/** The results of all files in their order, and their notes. Throws when no file gave one. */
function gather(files, outcomes, ctx) {
  const results = outcomes.flatMap(outcome => outcome.results);
  const problems = outcomes.map(outcome => outcome.problem);
  if (!results.length && problems.some(Boolean)) throw problems.find(Boolean);
  for (const outcome of outcomes) outcome.notes.forEach(note => ctx.note(...note));
  for (const [index, problem] of problems.entries()) {
    if (!problem) continue;
    const { name } = files[index];
    const which = problem.message.includes(name) ? '' : `"${name}". `;
    ctx.note('Skipped: ' + which + problem.message);
  }
  return results;
}

/**
 * Works through many files with work(file, index, ctx) and returns all results. Several files are processed at
 * once, but results and notes keep the order of the files. One bad file does not throw away the others, but it
 * is always reported. With { skipBad: false } it ends the run.
 */
I.each = async (files, ctx, work, { skipBad = true } = {}) => {
  const several = files.length > 1;
  const outcomes = [];
  const parts = files.map(() => 0); // how far each file is, 0 to 1
  const done = new Set();
  const again = [];
  let active = 0;
  let failure = null;

  const report = text => {
    const picture = 'Picture ' + Math.min(done.size + 1, files.length) + ' of ' + files.length;
    const label = several ? picture : 'Working';
    const part = parts.reduce((sum, value) => sum + value, 0) / files.length;
    ctx.progress(part, text && active === 1 ? label + ': ' + text : label);
  };

  const processFile = async (index, isLastTry) => {
    if (failure) return;
    const outcome = (outcomes[index] = { results: [], notes: [], problem: null });
    const fileCtx = Object.assign(Object.create(ctx), {
      note: (...note) => outcome.notes.push(note),
      progress: (part, text) => {
        parts[index] = part || 0;
        report(text);
      },
    });
    active++;
    try {
      report();
      await ctx.tick();
      outcome.results = [].concat(await work(files[index], index, fileCtx));
    } catch (error) {
      if (I.isMemoryError(error) && !isLastTry) again.push(index);
      else if (error instanceof DC.UserError && several && skipBad) outcome.problem = error;
      else failure ||= error;
    }
    active--;
    if (again.includes(index) && !isLastTry) return;
    parts[index] = 1;
    done.add(index);
  };

  if (several)
    await inParallel(
      files.length,
      index => pixelsIn(files[index]),
      index => processFile(index, false),
    );
  else await processFile(0, true);
  // A file that did not fit into the memory next to others may fit alone.
  for (const index of again) await processFile(index, true);
  if (failure) throw failure;
  return gather(files, outcomes, ctx);
};
