"""refused.py <samples folder>: files that are locked, damaged, of another format, hostile or far too large."""

import io
import random
import shutil
import struct
import subprocess
import sys
import zipfile
import zlib
from pathlib import Path

import docx
import openpyxl
import pymupdf
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from pptx import Presentation

FOLDER = Path(sys.argv[1]) / 'refused'
FOLDER.mkdir(parents=True, exist_ok=True)
MEGABYTE = 1_000_000
DOCUMENT = 'word/document.xml'
chance = random.Random(11)


def small_document(change=lambda document: None):
    document = docx.Document()
    document.add_paragraph('A small letter')
    change(document)
    file = io.BytesIO()
    document.save(file)
    return file.getvalue()


def with_parts(package, parts):
    """The same package, with other or more parts. A part can be bytes, or a size: so many spaces."""
    file = io.BytesIO()
    with (
        zipfile.ZipFile(io.BytesIO(package)) as source,
        zipfile.ZipFile(file, 'w', zipfile.ZIP_DEFLATED) as target,
    ):
        for name in source.namelist():
            if name not in parts:
                target.writestr(name, source.read(name))
        for name, content in parts.items():
            with target.open(name, 'w', force_zip64=False) as part:
                if isinstance(content, bytes):
                    part.write(content)
                else:
                    for _ in range(content // MEGABYTE):
                        part.write(b' ' * MEGABYTE)
    return file.getvalue()


def write(name, content):
    (FOLDER / name).write_bytes(content)


# ---- compound files: Excel 97 to 2003, and every locked file of Office
SECTOR = 512
END, FREE, IS_TABLE = 0xFFFFFFFE, 0xFFFFFFFF, 0xFFFFFFFD


def sectors_of(content):
    return -(-len(content) // SECTOR)


def compound_file(streams):
    """A compound file with some streams. Each has to be longer than 4,095 bytes, because short ones are stored elsewhere."""
    table = [IS_TABLE, END]  # sector 0 is the table itself, sector 1 the list of streams
    entries = [directory_entry('Root Entry', 5, first=END, size=0, child=1)]
    data = b''
    for number, (name, content) in enumerate(streams.items(), 1):
        first, count = len(table), sectors_of(content)
        table += [*range(first + 1, first + count), END]
        following = number + 1 if number < len(streams) else FREE
        entries.append(directory_entry(name, 2, first, len(content), following=following))
        data += content.ljust(count * SECTOR, b'\0')
    table += [FREE] * (SECTOR // 4 - len(table))
    header = (
        bytes.fromhex('d0cf11e0a1b11ae1')
        + bytes(16)
        + struct.pack('<5H6x', 0x3E, 3, 0xFFFE, 9, 6)
        + struct.pack('<9I', 0, 1, 1, 0, 4096, END, 0, END, 0)
        + struct.pack('<109I', 0, *[FREE] * 108)
    )
    sectors = struct.pack(f'<{SECTOR // 4}I', *table) + b''.join(entries).ljust(SECTOR, b'\0')
    return header + sectors + data


def directory_entry(name, kind, first, size, child=FREE, following=FREE):
    letters = name.encode('utf-16-le')
    return (
        letters.ljust(64, b'\0')
        + struct.pack('<HBB', len(letters) + 2, kind, 1)
        + struct.pack('<3I', FREE, following, child)
        + bytes(36)
        + struct.pack('<IQ', first, size)
    )


NOISE = chance.randbytes(6000)
locked_package = compound_file({'EncryptionInfo': NOISE[:4500], 'EncryptedPackage': NOISE})
for ending in ('docx', 'xlsx', 'pptx'):
    write('locked.' + ending, locked_package)

START_OF_BOOK = struct.pack('<2H2H12x', 0x809, 16, 0x600, 5)
PASSWORD_NEEDED = struct.pack('<2H', 0x2F, 54) + struct.pack('<3H', 1, 1, 1) + NOISE[:48]
write('locked.xls', compound_file({'Workbook': START_OF_BOOK + PASSWORD_NEEDED + NOISE}))

whole = compound_file({'Workbook': START_OF_BOOK + NOISE})
write('noise.xls', whole)
write('half.xls', whole[: len(whole) // 2])
# The second sector of the workbook says that it follows itself.
place = SECTOR + 4 * 3
write('endless.xls', whole[:place] + struct.pack('<I', 3) + whole[place + 4 :])

ENCRYPTED = """<?xml version="1.0"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">
  <manifest:file-entry manifest:full-path="{}" manifest:media-type="text/xml" manifest:size="6000">
    <manifest:encryption-data manifest:checksum-type="SHA256/1K" manifest:checksum="AAAA"/>
  </manifest:file-entry>
</manifest:manifest>"""
# LibreOffice locks each part of a file, or since version 24.8 the file as a whole.
for name, part in (('locked.ods', 'content.xml'), ('locked_as_a_whole.ods', 'encrypted-package')):
    with zipfile.ZipFile(FOLDER / name, 'w') as archive:
        archive.writestr('mimetype', 'application/vnd.oasis.opendocument.spreadsheet')
        archive.writestr(part, NOISE)
        archive.writestr('META-INF/manifest.xml', ENCRYPTED.format(part))

# ---- other formats, and files that are not what their names say
write('letter.docx', small_document())
deck = Presentation()
deck.slides.add_slide(deck.slide_layouts[6])
deck.save(FOLDER / 'deck.pptx')
for ending, source in (('doc', 'letter.docx'), ('odt', 'letter.docx'), ('ppt', 'deck.pptx')):
    subprocess.run(
        [
            *('soffice', f'-env:UserInstallation=file://{FOLDER.resolve()}/profile', '--headless'),
            *('--convert-to', ending, '--outdir', FOLDER, FOLDER / source),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        timeout=100,
    )
    if not (FOLDER / source).with_suffix('.' + ending).exists():
        raise FileNotFoundError(f'LibreOffice did not write {source} as {ending}')
shutil.rmtree(FOLDER / 'profile')
letter = small_document()
write('half.docx', letter[: len(letter) // 2])
write('text_only.docx', b'This is a text with the name of a Word file.')

locked = pymupdf.open()
locked.new_page().insert_text((72, 72), 'A small letter')
locked.save(
    FOLDER / 'locked.pdf',
    encryption=pymupdf.PDF_ENCRYPT_AES_256,
    user_pw='secret',
    owner_pw='owner',
)

# ---- files that try to do something
SCRIPT = '<script>window.wasHacked = true</script>'
EVIL_PAGE = f"""<!doctype html><html><head><title>Evil</title>{SCRIPT}</head>
<body onload="window.wasHacked = true"><h1 onclick="window.wasHacked = true">Evil page</h1>
<p><a href="javascript:window.wasHacked=true">bad link</a> <a href="https://example.com">good link</a></p>
<img src="x" onerror="window.wasHacked = true"><svg>{SCRIPT}</svg>
<iframe src="javascript:parent.wasHacked=true"></iframe><form action="https://example.com"><button>Go</button></form>
</body></html>"""
write('evil.html', EVIL_PAGE.encode())
write(
    'evil.md',
    (
        'Intro text. ' * 200
        + '\n\n# Evil notes\n\n<img src=x onerror="window.wasHacked = true">\n\n'
        + SCRIPT
        + '\n\n[bad link](javascript:window.wasHacked=true) [good link](https://example.com)'
        + '\n\n![spy](https://example.com/spy.png)\n'
    ).encode(),
)


def add_evil(document):
    """A link that is a script, a picture on the web, a page with a script as a part, and a macro."""
    paragraph = document.add_paragraph()
    for text, target in (
        ('bad link', 'javascript:window.wasHacked=true'),
        ('program', 'file:///C:/Windows/System32/calc.exe'),
        ('good link', 'https://example.com'),
    ):
        link = document.part.relate_to(target, RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
        paragraph._p.append(
            parse_xml(
                f'<w:hyperlink {nsdecls("w", "r")} r:id="{link}">'
                f'<w:r><w:t xml:space="preserve">{text} </w:t></w:r></w:hyperlink>'
            )
        )
    text = '<img src=x onerror="window.wasHacked = true"> & <b>not bold</b>'
    document.add_paragraph(text)


write('evil.docx', with_parts(small_document(add_evil), {'word/vbaProject.bin': NOISE}))

# ---- small files that become enormous
write('large_text.docx', with_parts(letter, {DOCUMENT: 300 * MEGABYTE}))
pictures = {f'word/media/picture{number}.png': 45 * MEGABYTE for number in range(30)}
write('many_parts.docx', with_parts(letter, pictures))
write('many_files.docx', with_parts(letter, {f'word/{number}.xml': b'' for number in range(25000)}))


def lying(package, name):
    """The package says that one of its parts is very small. Its real size only shows when it is unpacked."""
    with zipfile.ZipFile(io.BytesIO(package)) as archive:
        size = struct.pack('<I', archive.getinfo(name).file_size)
    changed = package.replace(size, struct.pack('<I', 1000))
    if changed == package:
        raise ValueError(f'the size of {name} is not in the package')
    return changed


write(
    'small_by_its_own_words.docx', lying(with_parts(letter, {DOCUMENT: 300 * MEGABYTE}), DOCUMENT)
)

ENTITIES = '<!DOCTYPE x [<!ENTITY a "ha">' + ''.join(
    f'<!ENTITY {name} "{f"&{before};" * 10}">'
    for before, name in zip('abcdefghi', 'bcdefghij', strict=True)
)
LAUGHS = (
    f'<?xml version="1.0"?><!--{"x" * 3000}-->{ENTITIES}]>'
    f'<w:document {nsdecls("w")}><w:body><w:p><w:r><w:t>&j;</w:t></w:r></w:p></w:body></w:document>'
)
write('laughs.docx', with_parts(letter, {DOCUMENT: LAUGHS.encode()}))

# ---- parts in parts in parts
DEEP = 5000


def nested(start, content, end):
    return (start * DEEP + content + end * DEEP).encode()


tables = nested('<w:tbl><w:tr><w:tc>', '<w:p/>', '</w:tc></w:tr></w:tbl>')
document = f'<w:document {nsdecls("w")}><w:body>'.encode() + tables + b'</w:body></w:document>'
write('deep.docx', with_parts(letter, {DOCUMENT: document}))
write('deep.html', nested('<div><table><tr><td>', 'deep inside', '</td></tr></table></div>'))
write('deep_lists.html', nested('<ul><li>', 'deep inside', '</li></ul>'))
write('deep.md', ('>' * DEEP + ' deep inside\n').encode())
write('deep_lists.md', ''.join(' ' * (2 * n) + f'- {n}\n' for n in range(1500)).encode())
write('deep.json', nested('[', '1', ']'))

# ---- more than a sheet can hold, and pictures that say they are huge
write('too_many_rows.csv', b'1,2\n' * 1_050_000)
write('too_many_columns.csv', b'1,' * 20000 + b'1\n')
write('one_long_line.txt', b'0123456789' * 100_000)


def huge_png(width, height):
    """The head of a picture with so many pixels, and only a few of them."""

    def chunk(kind, content):
        check = zlib.crc32(kind + content)
        return struct.pack('>I', len(content)) + kind + content + struct.pack('>I', check)

    head = struct.pack('>2I5B', width, height, 8, 2, 0, 0, 0)
    return (
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', head)
        + chunk(b'IDAT', zlib.compress(bytes(100_000)))
        + chunk(b'IEND', b'')
    )


write('huge_picture.png', huge_png(60000, 60000))


def add_huge_picture(document):
    picture = io.BytesIO(huge_png(60000, 60000))
    document.add_picture(picture, width=docx.shared.Cm(10))


write('huge_picture.docx', small_document(add_huge_picture))

workbook = openpyxl.Workbook()
workbook.active.append(['Name', 'Ali'])
file = io.BytesIO()
workbook.save(file)
book = file.getvalue()
write('large_sheet.xlsx', with_parts(book, {'xl/worksheets/sheet1.xml': 300 * MEGABYTE}))
write('many_parts.xlsx', with_parts(book, {f'xl/{n}.xml': 45 * MEGABYTE for n in range(30)}))
