// The part above both text recognition tools: warnings about the chosen language, and the choice of a language file.
'use strict';
const DC = window.DC;
const O = (DC.office ||= {});
const el = DC.el;

const NASTALIQ =
  'Urdu in Nastaliq letters, the sloping style of most Urdu books and newspapers, cannot be read reliably: even on a clean test page about 1 in 5 letters was wrong, so most words were wrong. Only Urdu in straight Naskh letters works.';
const DIGITS =
  'Numbers are the weak point of text recognition. Numbers in Arabic digits (٠١٢٣٤) are mostly read wrongly.';
const ADVICE =
  'Choose a Tesseract language file (.traineddata). The project tessdata_fast on GitHub has more than 100 languages.';

async function bytesOf(file) {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new DC.UserError(`"${file.name}" could not be read. Choose it again.`);
  }
}

const warning = text => el('div', { class: 'msg warn' }, text);

/** The editor of the text recognition tools. data() gives { trained: { name, data } } when a language file is needed. */
O.languagePicker = (host, files, api) => {
  const box = el('div');
  host.append(box);

  // The page starts this part again when files are added. The choice stays with the options: { name, size, data }.
  // `data` is a promise, because a big file on a slow disk takes a while.
  const chosen = () => api.opts.$language;

  const input = el('input', {
    type: 'file',
    accept: '.traineddata,.gz',
    hidden: true,
    'aria-label': 'Choose a language file',
    onchange: () => {
      const [file] = input.files;
      input.value = '';
      if (file) choose(file);
    },
  });

  function choose(file) {
    api.opts.$language = { name: file.name, size: file.size, data: bytesOf(file) };
    forgetWhenUnreadable();
    api.changed();
    draw();
  }

  async function forgetWhenUnreadable() {
    const language = chosen();
    try {
      await language?.data;
    } catch (problem) {
      const isStillChosen = chosen() === language;
      if (!api.alive() || !isStillChosen) return;
      delete api.opts.$language;
      draw();
      api.say(problem.message);
    }
  }

  function fileChoice() {
    const language = chosen();
    const button = { type: 'button', class: 'btn alt sm', onclick: () => input.click() };
    return [
      el(
        'p',
        { class: 'lead' },
        language ? `Language file: ${language.name} (${DC.size(language.size)})` : ADVICE,
      ),
      el(
        'div',
        { class: 'bar' },
        input,
        el(
          'button',
          button,
          DC.icon('plus'),
          language ? 'Change language file' : 'Choose language file',
        ),
      ),
    ];
  }

  function draw() {
    const { lang } = api.opts;
    const parts = [];
    if (/urd/.test(lang)) parts.push(warning(NASTALIQ));
    if (/ara|urd/.test(lang)) parts.push(warning(DIGITS));
    if (lang === 'own') parts.push(...fileChoice());
    box.replaceChildren(...parts);
  }

  api.onOpts(id => {
    if (id === 'lang') draw();
  });
  forgetWhenUnreadable();
  draw();

  return {
    data: async () => {
      const language = chosen();
      if (api.opts.lang !== 'own' || !language) return {};
      return { trained: { name: language.name, data: await language.data } };
    },
  };
};
