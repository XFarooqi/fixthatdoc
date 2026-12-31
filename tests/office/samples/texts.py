"""texts.py <samples folder>: web pages, Markdown and plain texts."""

import sys
from pathlib import Path

FOLDER = Path(sys.argv[1]) / 'texts'
FOLDER.mkdir(parents=True, exist_ok=True)

TEXTS = {
    # A saved page that names files on the web, and has parts that a document cannot have.
    'saved_page.html': """<!doctype html>
<html>
  <head>
    <title>Saved page</title>
    <link rel="stylesheet" href="https://example.invalid/a.css">
    <style>h2 { color: #c00000 } .even { background: #ffff00 }</style>
  </head>
  <body>
    <h1>Price list</h1>
    <h2>Red heading</h2>
    <img src="https://example.invalid/logo.png" alt="logo">
    <svg width="200" height="80" viewBox="0 0 200 80">
      <rect width="200" height="80" fill="#00aa77"/>
    </svg>
    <input type="text">
    <iframe src="https://example.invalid"></iframe>
    <table border="1">
      <tr><th>Item</th><th>Price</th></tr>
      <tr class="even"><td>Pen</td><td>1.50</td></tr>
    </table>
    <ul><li>one</li><li>two<ol><li>two and a half</li></ol></li></ul>
    <p dir="rtl">قیمت 1,250 روپے</p>
  </body>
</html>
""",
    'made_by_script.html': """<html><body><div id="root"></div><script>
document.getElementById('root').textContent = 'Written by a script ' + 'x'.repeat(50);
</script></body></html>
""",
    'notes.md': """# Project notes

Some **bold**, *italic* and `code` words with a [link](https://example.com).

## Tasks

1. First
2. Second
   - nested point
3. Third

> A quoted line.

| Name | Quantity |
|:-----|---------:|
| Pen | 10 |
| دفتر | 5 |

```
let total = 10;
```

- [x] done
- [ ] open
""",
    'list.txt': """Shopping list

  1. Rice    5 kg
  2. Sugar   2 kg
یہ اردو متن ہے
""",
}
for name, text in TEXTS.items():
    (FOLDER / name).write_text(text, encoding='utf-8')
(FOLDER / 'arabic_windows.txt').write_text('الاسم والمدينة\nعلي من الرياض\n', encoding='cp1256')
