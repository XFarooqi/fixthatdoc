<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.svg" />
    <img src="brand/logo.svg" alt="FixThatDoc" height="72" />
  </picture>
</h1>

<h3 align="center">Fix your documents. Locally.</h3>

<p align="center">
  60 tools for PDFs, pictures and Office files, in <b>one HTML file</b>.<br />
  No installation. No account. No upload.
</p>

<p align="center">
  <a href="../../releases/latest"><b>Download</b></a> ·
  <a href="https://xfarooqi.github.io/fixthatdoc/"><b>Web version</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="#for-developers"><b>For developers</b></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/demo-dark.gif" />
    <img src="docs/demo.gif" alt="Too big is ticked, Compress PDF is opened, and a file of 426 KB becomes 94 KB" width="830" />
  </picture>
</p>

## Start

**Computer or Android phone:** [download fixthatdoc.html](../../releases/latest/download/fixthatdoc.html)
(15 MB) and open it. On Android, open it with Chrome.

**iPhone or iPad:** open the [web version](https://xfarooqi.github.io/fixthatdoc/) in Safari. Apple does
not let Safari open a web page that is saved on the phone, so the downloaded file does not work there.
The web version is the same app. It needs internet to open, but your files still stay on your phone.

Then tick what is wrong with your document, choose a tool and add your file.

Oldest browsers that work: Chrome and Edge 109, Firefox 115, Safari 16.4.

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/how-it-works-dark.svg" />
    <img src="docs/how-it-works.svg" alt="Your file goes into the page in your browser and comes out fixed. There is no server." width="830" />
  </picture>
</p>

Your files are never uploaded. There is no server that could receive them, and the page tells the browser
to block network requests. Redacted text is removed from the file, not just covered. If a result is
missing something, the app says so.

<details>
<summary>What it cannot do</summary>

- **PDF to Word, Excel and PowerPoint:** simple pages come out well, complicated layouts need work.
- **Old formats:** DOC, PPT, ODT and ODP cannot be read. XLS and ODS can.
- **Text recognition:** English, Arabic and Urdu in print. No handwriting, no Nastaliq.
- **Charts, Word formulas and comments:** you are told about them, but they are not converted.
- **Signed PDFs:** any change makes a digital signature invalid. You are warned first.
- **Very large files:** they need memory, and a phone gives up earlier than a computer.

</details>

## Is it safe?

The app sends nothing over the internet. All libraries in it are open source and
[listed with their versions](vendor/README.md). [Security](SECURITY.md) explains what protects your files
and how to report a problem.

## For developers

You need [Node](https://nodejs.org) 22 or newer, and no packages:

```sh
node build.mjs    # writes dist/fixthatdoc.html
```

```mermaid
flowchart LR
  src["<b>src</b><br/>the page and its tools"] --> build(["<b>build.mjs</b>"])
  brand["<b>brand</b><br/>logo and icons"] --> build
  engines["<b>engine-pdf</b><br/><b>engine-image</b><br/><b>engine-office</b>"] -->|built into| vendor["<b>vendor</b><br/>engines and libraries"]
  vendor --> build
  build --> page["<b>dist/fixthatdoc.html</b><br/>one file, ready to use"]
```

| Folder          | What is in it                                     |
| --------------- | ------------------------------------------------- |
| `src`           | The page, the tools and the styles                |
| `engine-pdf`    | Changes, compresses, redacts and locks PDF files  |
| `engine-image`  | Reads and writes picture formats                  |
| `engine-office` | Word, Excel, PowerPoint, HTML and OCR             |
| `vendor`        | The built engines and all libraries, ready to use |
| `brand`         | Logo and icons                                    |
| `docs`          | How the code works, and the pictures on this page |
| `scripts`       | What the builds of the engines have in common     |
| `tests`         | Quick tests, and tests in three browsers          |

**Next:** [Contribute](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) ·
[Security](SECURITY.md) · [Changes](CHANGELOG.md)

## Licence

[MIT](LICENSE) © 2026 Abdul Raheem. The libraries and fonts inside have
[their own licences](vendor/README.md).
