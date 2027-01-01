# Security

## Reporting a problem

Please do not open a public issue. Use "Report a vulnerability" on the Security page of this
repository, which only the maintainers can read. Say how to reproduce the problem. If a file is needed,
make one with invented content.

## How your files are protected

- The page has no server and sends nothing. Its content security policy (`default-src 'none'`) makes the
  browser refuse network requests, also those of a library or of a file you open.
- The policy lists the checksums of the page's own scripts. The browser runs no others.
- HTML from a file is cleaned with DOMPurify and laid out in a frame that cannot run scripts. Other text
  from files is never used as HTML.
- Redacted text is taken out of the file. The finished file is searched for it before you can save it.

## Limits

- The policy does not cover everything a script can do, such as opening another address or using WebRTC.
  A foreign script would have to run first, which the checksums prevent.
- Browser extensions can read any page, also this one.
- A password on a PDF is as strong as you make it. Many programs ignore the settings "no printing" and
  "no copying".
- A search cannot find words in pictures and scans. To redact them, draw a box over them.
- Text recognition (OCR) puts hidden text into a scan. It can lie beside the words in the picture, where a
  box misses it. "Redact PDF" says so, and "Turn marked pages into pictures" removes all of it.
