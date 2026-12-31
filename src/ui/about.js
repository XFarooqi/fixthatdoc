'use strict';
// The "Licences and limits" window.
const DC = window.DC;
const { el } = DC;

const LIMITS = [
  'Your files stay on this device. Nothing in this page sends them anywhere, and its security policy makes the browser refuse network requests.',
  'Works in current Chrome, Edge, Safari and Firefox on a computer. iPhone and iPad cannot open the saved file, only the web version.',
  'Word, Excel and PowerPoint conversions rebuild the layout, so complicated pages can look different. Compare before you send them.',
  'Remove background works on plain, even backgrounds. Enlarging a picture adds pixels, not detail.',
  'A signature placed on a PDF is a picture, not a certificate-based digital signature.',
  'Very large files depend on the memory of your device.',
];

const isLicenceText = ([key]) => key.endsWith('-licences');

/** One line for each library, also when it consists of several files. */
const libraryLines = libraries =>
  new Set(
    libraries.map(([, { name, version, license, url }]) =>
      [name, version, license, url].filter(Boolean).join(' · '),
    ),
  );

/** A full licence text. It is unpacked when it is opened for the first time. */
function licenceText([key, { name }]) {
  const text = el('div', { class: 'lic', tabIndex: 0 }, 'Loading…');
  const details = el('details', {}, el('summary', {}, name), text);
  const load = async () => {
    try {
      text.textContent = new TextDecoder().decode(await DC.libBytes(key));
    } catch (error) {
      text.textContent = error.message;
    }
  };
  details.addEventListener('toggle', load, { once: true });
  return details;
}

function openAbout() {
  const libraries = Object.entries(DC.libraries);
  const content = el(
    'div',
    {},
    el('p', {}, 'FixThatDoc ' + DC.version),
    el('h2', {}, 'Good to know'),
    el(
      'ul',
      {},
      LIMITS.map(limit => el('li', {}, limit)),
    ),
    el('h2', {}, 'Open-source parts'),
    el(
      'ul',
      {},
      [...libraryLines(libraries.filter(library => !isLicenceText(library)))].map(line =>
        el('li', {}, line),
      ),
    ),
    el('h2', {}, 'Full licence texts'),
    libraries.filter(isLicenceText).map(licenceText),
  );
  DC.dialog('Licences and limits', content, [['Close', '']]);
}

document.getElementById('about').addEventListener('click', openAbout);
