'use strict';
// What every tool for PDF files needs around its work.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

/** What to tell the user when something failed: our own sentences as they are, others after a sentence of ours. */
P.reason = (error, what) => {
  if (error instanceof UserError) return error.message;
  console.warn(error);
  return `${what}: ${error.message}`;
};

/**
 * What the user has started in an editor and what is still running when Start is pressed: a search, a picture that is
 * being opened. add(job): job resolves with a sentence when it did not work. all() waits, and refuses with that
 * sentence, because the result would lack something that was asked for.
 */
P.pending = () => {
  const jobs = new Set();
  return {
    add(job) {
      jobs.add(job);
      const tidy = () => jobs.delete(job);
      job.then(tidy, error => {
        tidy();
        console.error(error);
      });
    },
    async all() {
      for (const problem of await Promise.all([...jobs])) if (problem) throw new UserError(problem);
    },
  };
};

/**
 * DC.tool for tools that read PDF files. After a failure that nobody expected, the files are looked at closely: when
 * one is damaged, that is the reason to give. Everything else stays as it is, so that our own faults can be found.
 */
P.tool = tool => {
  const { run, view } = tool;
  const explained = async (work, files) => {
    try {
      return await work();
    } catch (error) {
      throw await reasonFor(error, files);
    }
  };
  DC.tool({
    ...tool,
    run: (files, options, ctx) => explained(() => run(files, options, ctx), files),
    ...(view && {
      view: (host, files, api) => explained(() => view(host, files, api), files),
    }),
  });
};

async function reasonFor(error, files) {
  const isKnown = error instanceof UserError || error instanceof DC.Cancelled;
  if (isKnown || /memory|allocation/i.test(error.message)) return error;
  const documents = files.filter(({ kind }) => kind === 'pdf');
  for (const file of documents) if (await isDamaged(file)) return cannotWorkWith(file, error);
  // The names that pdf.js gives its errors. They are about the file, also when nothing else is wrong with it.
  const isFromViewer = /^(UnknownErrorException|InvalidPDFException|FormatError)$/.test(error.name);
  return isFromViewer && documents.length === 1 ? cannotWorkWith(documents[0], error) : error;
}

async function isDamaged(file) {
  try {
    return await P.engine('isDamaged', { bytes: await file.bytes(), password: file.password });
  } catch {
    return false; // the first error says more
  }
}

function cannotWorkWith(file, error) {
  console.warn(error);
  return new UserError(
    `"${file.name}" is damaged, and this tool cannot work with it. Try the Repair PDF tool first.`,
  );
}

/** Run fn for each file with its own slice of the progress bar. */
P.each = async (files, ctx, fn) => {
  const out = [];
  for (let i = 0; i < files.length; i++) {
    const pre = files.length > 1 ? `File ${i + 1} of ${files.length}. ` : '';
    const sub = Object.assign(Object.create(ctx), {
      progress: (f, t) => ctx.progress((i + (f || 0)) / files.length, t ? pre + t : null),
    });
    out.push(...[].concat(await fn(files[i], sub, i)));
    await ctx.tick();
  }
  return out;
};
