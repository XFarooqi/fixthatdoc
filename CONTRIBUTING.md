# Contributing

Thank you for helping. Bug reports, test files and small fixes are as welcome as new tools.

## Before you report a bug

Say which tool, which browser and which version (it is under "Licences and limits"). A file that
shows the fault helps most. **Never attach a private document.** Issues are public. Make a small
file with invented content that shows the same fault, or describe how the file was made.

A security problem goes through a private report, see [SECURITY.md](SECURITY.md).

## Getting started

You need Node 22 or newer. Building needs no packages:

```sh
node build.mjs              # writes dist/fixthatdoc.html
```

Open the file in a browser. After a change, build again and reload.

For the checks:

```sh
npm ci --ignore-scripts     # ESLint, Prettier, Playwright
npm run lint
npm test                    # quick tests without a browser
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts fit together and how to add a
tool.

## Rules for every change

1. **Nothing is lost silently.** A tool either does the job completely or says what was left out,
   with `ctx.note('...')`. It never returns a wrong or partial result as if it were fine.
2. **No needless loss.** Do not re-encode a picture when its original data can be used. Do not turn
   text into pictures. A compressed file is never larger than the original.
3. **Nothing leaves the page.** No network access, no tracking, no remote fonts. The page policy in
   `build.mjs` enforces it. Do not loosen it.
4. **Files are hostile.** Text from a file goes into the page with `textContent`, never as HTML.
   Sizes from a file are checked before memory is reserved for them.
5. **It works for everybody.** Every control has a name for screen readers and works with the
   keyboard, with touch and at a width of 390 pixels.

## Code style

Prettier and ESLint decide about form. For the rest:

- Names say what a thing is: `pageCount`, not `n`. Short names are fine for coordinates (`x`, `y`,
  `width`) and for names from a file format that a reader will look up in its specification.
- A function does one thing and fits on a screen. A file has one subject. When a file grows past
  about 500 lines, look for the second subject in it.
- Comments say why, not what. A comment about a file format names the section of the specification.
  A comment about a browser fault names the browser.
- Errors a user can do something about are a `DC.UserError` with a plain sentence. Everything else is
  a bug and may throw as it is.
- Text in the page is plain English in sentence case. Say what happened and what to do next.
- No new library without need. Every library makes the page larger for everybody, and its licence has
  to allow that it is passed on inside the page.

## Tests

Every fix comes with a check that fails without it.

| Command                                                | What it runs                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| `npm test`                                             | `tests/unit`: plain logic, in a second                              |
| `npm run test:browser`                                 | everything else, in Chromium, Firefox and WebKit, on the built page |
| `npm run test:browser -- --browser firefox --only pdf` | a part of it                                                        |

The browser tests make their sample files with Python and judge most results with other programs than
the app itself, such as pikepdf, PyMuPDF, Pillow and openpyxl. They need:

```sh
npx playwright install --with-deps chromium firefox webkit
python3 -m venv .venv
.venv/bin/pip install -r tests/requirements.txt
# or the same programs and fonts from another source
sudo apt-get install libreoffice poppler-utils qpdf fonts-dejavu-core fonts-liberation \
  fonts-noto-core fonts-noto-cjk fonts-tlwg-loma-otf
PYTHON=.venv/bin/python npm run test:browser
```

Each folder in `tests` belongs to a part of the app and lists its jobs in `jobs.mjs`. `run.mjs`
explains the options.

What needs no clicks is a table of cases: a tool, its files and options, and the notes or the refusal
that the user must get. `tests/lib/cases.mjs` runs such a table and saves the results. A Python script
judges them, with the help of `tests/lib/results.py`.

## Changing an engine

`vendor/` holds libraries and our own engines, built and ready, so that nobody needs to build them to
work on the page. If you change something in `engine-pdf`, `engine-image` or `engine-office`, rebuild
it and commit the result together with the source:

```sh
cd engine-pdf
npm ci --ignore-scripts
node build.mjs
```

The versions are pinned, and the same source always gives the same bytes.
