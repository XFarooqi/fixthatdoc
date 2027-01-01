# How FixThatDoc works

The result of the build is one HTML file. It has no server and loads nothing. Everything a tool needs,
from the PDF renderer to the fonts, is inside the file.

## The folders

| Folder          | What is in it                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `src/core`      | Things every tool uses: page elements, file kinds, file names, libraries, the tool list                   |
| `src/ui`        | The page around the tools: start page, search, forms, file list, results, Back and Forward                |
| `src/tools`     | The tools, by area: `pdf`, `editors`, `image`, `id`, `office`. Helpers of an area are in its `lib` folder |
| `src/styles`    | The style sheets                                                                                          |
| `brand`         | The logo and the icons. The build puts `mark.svg` into the header and `favicon.svg` into the head         |
| `engine-pdf`    | Changes PDF files: pages, compression, redaction, forms, encryption                                       |
| `engine-image`  | Reads and writes picture formats without the losses of a canvas                                           |
| `engine-office` | Reads Word, Excel, PowerPoint, HTML and PDF, lays out pages, writes the results, runs OCR                 |
| `vendor`        | Libraries and the built engines. `manifest.json` lists each with version, licence and source              |
| `scripts`       | `engine.mjs`: what the builds of the engines have in common                                               |
| `tests`         | See [CONTRIBUTING.md](../CONTRIBUTING.md#tests)                                                           |

## The build

`build.mjs` puts everything into `src/index.html`:

- Every file of `src` becomes a function of its own, so its names stay private. Files share things by
  attaching them to the global object `DC`. `core` starts first, then the parts of `ui` that tools use,
  then the `lib` folders of all areas, then the tools, then the pages. **Within `lib` and between tools,
  use what another file attached only inside functions, not while the file loads.** Then the order does
  not matter.
- Every library becomes a block of Brotli data, written as base64. It is unpacked when a tool first
  needs it, so opening the page stays quick. The blocks are the last part of the file, so the page is
  drawn before the browser has read them, and `DC.libBytes` waits until they are there. Brotli makes the
  file 20% smaller than gzip, but browsers cannot unpack it from a script, so the page contains
  Google's decoder.
- The content security policy gets the checksums of the scripts. The browser runs no others.

The build needs only Node. It caches the compressed libraries in `.cache`.

## A tool

A tool declares itself:

```js
DC.tool({
  id: 'reverse-text', // also its address: #/reverse-text
  name: 'Reverse text',
  icon: 'refresh-cw', // a name in vendor/page/icons.json
  desc: 'Write a text file backwards', // on the start page
  keywords: 'mirror backwards', // more words for the search
  accept: ['txt'], // kinds from src/core/detect.js. 'image' means every picture kind
  options: [{ id: 'lines', type: 'check', label: 'Keep the order of the lines', def: true }],
  async run(files, options, ctx) {
    const results = [];
    for (const [index, file] of files.entries()) {
      ctx.progress(index / files.length, file.name);
      await ctx.tick();
      const text = await file.text();
      results.push({
        name: file.stem + '-reversed.txt',
        blob: DC.blob(reverse(text, options.lines), 'txt'),
      });
    }
    return results;
  },
});
```

Add its id to `categories` in `src/ui/categories.js`, and it is on the start page. If it fixes
something that can be wrong with a file, add it to `problems` there too. Words in Urdu and Arabic for
the search go into `src/ui/search-words.js`. `NEXT_TOOLS` in `src/ui/results.js` says which tools the
page offers to go on with a result.

More fields, all optional: `long` (introduction on the tool's page, until there is a file), `tip` (one
short sentence that is needed during the work and stays), `action` (text of the button),
`min` and `max` (number of files), `order` (the user can sort the files), `sortNames` (new files are
sorted by name), `forSize` (it is used to save space, so the result says how much was saved), `roles`
(what the first, second… file is, such as "Front" and "Back"), `view` (an editor, see below).

### Options

`{ id, type, label, def }` and, where they fit, `help`, `choices` (`[[value, label], …]`), `min`,
`max`, `step`, `unit`, `placeholder`, `required`, `optional`, `show: (options, files) => boolean` and
`more: true` for what few people need. That is folded up under "More options".

A tool that also works without a file has `min: 0` and marks the text area for a pasted text with
`paste: true`. It stands where the files would be, as long as there are none.

Types: `seg` (a few choices side by side), `select`, `range`, `number`, `text`, `textarea`,
`password`, `check`, `color`, `pos9` (one of nine places, from `top-left` to `bottom-right`).

### Running

`run(files, options, ctx)` returns `[{ name, blob, note }]`. It must work without the page around it,
because the tests call `DC.run(id, files, options)`.

- `file.bytes()` gives a fresh copy each time. `file.text()` guesses old character sets and then sets
  `file.encoding`. `file.stem` is the name without its ending.
- `ctx.progress(0 … 1, text)` moves the bar. `await ctx.tick()` between two units of work lets the page
  draw and ends the run after Stop. Long work passes `ctx.signal` on.
- `ctx.note(text)` tells the user something about the result, above all what could not be kept. What is
  only good to know is `ctx.note(text, 'fact')`: it stands in grey below the result.
- `ctx.askPassword(name, wrong)` asks for a password and returns null when the user gives up.
- `throw new DC.UserError('A plain sentence.')` for everything the user can understand or change.

### An editor

`view(host, files, api)` fills `host` and returns `{ data, destroy, shown }`. `data()` returns what the
editor knows as plain values, for example `{ boxes: [{ page: 0, x, y, w, h }] }`. They are added to the
options of `run`, so everything can be tested without the editor. `shown()` is called when the editor
has its place on the page, and `destroy()` when it is no longer needed.

`api` has:

- `opts`, the current options, `set(id, value)` to change one and `onOpts(listener)` to hear of changes.
- `changed()`: call it when the user changes something in the editor. Older results are marked then,
  and the page asks before the work is thrown away.
- `slot(file)` is an empty place in the row of a file, for a field that the editor has for each file.
- `alive()` is false when the editor is no longer needed. Check it after every wait.
- `busy()` is true during a run.
- `say(text, tone)` shows a message, `askPassword(name, wrong)` asks for a password.

The page starts the editor again when files are added or removed. What the user did must survive that:
keep it in `api.opts` under a name that begins with `$`, for example `api.opts.$ranges`, together with
the file it belongs to. The page never touches these names.

Start waits until `view` has resolved. Resolve it as soon as `data()` can give a right answer, and draw
previews afterwards. `data()` may return a promise. **When the user has started something in the editor
that is still running, such as a search or a picture that is being opened, `data()` has to wait for
it.** Otherwise it would be missing in the result, and nobody would notice.

`DC.Stage` in `src/ui/stage.js` shows a picture with boxes that can be drawn, moved and resized with
mouse, finger or keyboard. Coordinates are fractions of the picture, from its top left corner.

## Shared helpers

**`DC.text`** writes text into PDF pages. It shapes Arabic and Urdu, orders mixed lines and embeds only
the letters that are used. No tool calls `drawText` of the PDF library.

```js
const text = await DC.text.engine(pdfDocument);
text.measure('سلام Hello', { size: 12, bold: true }); // { width, ascent, descent } in points
text.draw(page, 'سلام Hello', { x, y, size: 12, color: '#aa0000', align: 'center', angle: 30 });
await text.finish(); // embeds the fonts. Call it before saving
```

`text.missing` holds characters that no font has. Tell the user about them.

**`DC.pdf`** opens PDF files (`open` asks for a password), shows them with pdf.js (`view`, `canvas`),
starts work in the PDF engine (`engine(operation, arguments, onProgress, { signal })`) and has the page
grid (`grid`) and the page with boxes (`pageStage`) that several tools use. A PDF tool is declared with
`DC.pdf.tool`, which adds what all of them need.

**`DC.pdfEdit`** is the page with movable items of Edit PDF and Sign PDF. `src/tools/editors/lib/items.js`
describes the items. The preview and the saved file are drawn by the same functions. **`DC.pdfForm`**
reads and fills forms.

**`DC.img`** opens, changes and saves pictures. A picture is `{ data, width, height }` with plain RGBA
values. It does not go through a canvas where exact values matter, because a canvas rounds colours of
transparent pixels.

**`DC.canvasBlob`** makes a picture file from a canvas, and **`DC.checkCanvas`** has to be called
before pixels are read from one. Browsers with certain privacy settings give changed pixels, and every
browser gives PNG for a format it cannot write, both without a word.

## Engines and workers

The PDF engine, the picture engine and the text recognition run in workers, so the page stays usable and
Stop works at once. A few browsers refuse workers on pages opened from a file. Then the same code runs on
the page. The office engine always runs on the page, because it needs the browser's own HTML and fonts. It
pauses regularly, so that the page can react.

Two limits of browsers explain most of the code around workers:

- Safari does not let a worker of a `file://` page load a second script, so everything a worker needs
  has to be in the script it starts with.
- WebAssembly memory grows but never shrinks. A worker that has grown is ended and replaced.

`engine-pdf/plugins.mjs` changes a few lines of qpdf and pdf.js. Each change says why, and the build
stops when the line it expects is no longer there.

## Browsers

The oldest versions that work are Chrome and Edge 109 (the last ones for Windows 7), Firefox 115 (its
long-term version) and Safari 16.4. Before you use something newer, look up when these browsers got it.
In older browsers the start page says that some tools will not work.

- Safari 16.4 has a `CompressionStream` that cuts off the end of some results.
- Until version 17, Safari does not close a dialog with Escape while a field in it has the focus.
- pdf.js needs a few functions that these browsers lack. `engine-pdf/src/older-browsers.js` adds them.

## Losing nothing

A tool either keeps something or says that it did not.

- Pictures go into PDF files with their original bytes where the format allows it. A JPG is turned and
  cropped without decoding it.
- Text stays text. "Compress PDF" only touches pictures unless the user chooses otherwise.
- Every reader lists what it saw but could not convert (`warn.js` in `engine-office`).
- A result that would be larger than the original is replaced by the original.
