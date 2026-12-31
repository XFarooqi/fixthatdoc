"""unreadable_letters.py <samples folder>: PDFs whose fonts say only partly, wrongly or not at all which characters they show.

Every page shows the same three lines. A person can read them all, so a converter has to deliver them or say what is missing.
"""

import sys
from pathlib import Path

import pikepdf
import pymupdf
from pikepdf import Array, Dictionary, Name

FOLDER = Path(sys.argv[1]) / 'unreadable_letters'
FOLDER.mkdir(parents=True, exist_ok=True)
LINES = [
    'Employee record of Junaid Ahmed',
    'CNIC 35202-1234567-1, mobile 0300-1234567',
    'Salary Rs. 125,000 from 05/06/2026 (net 98,750.50)',
]
CHARS = list(dict.fromkeys(''.join(LINES)))


def truetype():
    path = Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
    return pymupdf.Font(fontfile=str(path)), path.read_bytes()


def character_table(codes, known):
    """The ToUnicode table for the codes whose character is in `known`."""
    rows = [f'<{code:04X}> <{ord(c):04X}>' for c, code in codes.items() if c in known]
    head = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /T def'
    space = '1 begincodespacerange <0000> <FFFF> endcodespacerange'
    body = f'{len(rows)} beginbfchar\n' + '\n'.join(rows) + '\nendbfchar'
    return f'{head}\n{space}\n{body}\nendcmap end end'.encode()


def composite_font(pdf, codes, known, table=None, compact=False):
    """A Type 0 font. `codes` gives the code of each character, `known` the characters the PDF names."""
    if compact:
        font = pymupdf.Font('helv')
        data = font.buffer
    else:
        font, data = truetype()
    glyphs = {c: font.has_glyph(ord(c)) for c in codes}
    program = pdf.make_stream(data)
    descriptor = Dictionary(
        Type=Name.FontDescriptor,
        FontName=Name('/ABCDEF+Body'),
        Flags=4,
        FontBBox=Array([-200, -300, 1200, 1000]),
        ItalicAngle=0,
        Ascent=900,
        Descent=-250,
        CapHeight=700,
        StemV=80,
    )
    if compact:
        program.Subtype = Name.CIDFontType0C
        descriptor.FontFile3 = program
    else:
        program.Length1 = len(data)
        descriptor.FontFile2 = program
    widths = Array([])
    for c, code in codes.items():
        widths.extend([code, Array([round(font.glyph_advance(ord(c)) * 1000)])])
    inner = Dictionary(
        Type=Name.Font,
        Subtype=Name.CIDFontType0 if compact else Name.CIDFontType2,
        BaseFont=Name('/ABCDEF+Body'),
        CIDSystemInfo=Dictionary(
            Registry=pikepdf.String('Adobe'), Ordering=pikepdf.String('Identity'), Supplement=0
        ),
        FontDescriptor=pdf.make_indirect(descriptor),
        W=widths,
    )
    if not compact:
        to_glyph = bytearray(2 * (max(codes.values()) + 1))
        for c, code in codes.items():
            to_glyph[2 * code : 2 * code + 2] = glyphs[c].to_bytes(2, 'big')
        inner.CIDToGIDMap = pdf.make_stream(bytes(to_glyph))
    outer = Dictionary(
        Type=Name.Font,
        Subtype=Name.Type0,
        BaseFont=Name('/ABCDEF+Body'),
        Encoding=Name('/Identity-H'),
        DescendantFonts=Array([pdf.make_indirect(inner)]),
    )
    if table:
        outer.ToUnicode = table
    elif known:
        outer.ToUnicode = pdf.make_stream(character_table(codes, known))
    return pdf.make_indirect(outer)


def bitmap_font(pdf):
    """A Type 3 font as old TeX files have it: plain codes, but glyph names that mean nothing."""
    shapes = Dictionary()
    names = Array([])
    for c in sorted(CHARS):
        name = f'/a{ord(c)}'
        ink = b'' if c == ' ' else b' 50 0 400 600 re f'
        shapes[name] = pdf.make_stream(b'600 0 0 0 500 700 d1' + ink)
        names.extend([ord(c), Name(name)])
    return pdf.make_indirect(
        Dictionary(
            Type=Name.Font,
            Subtype=Name.Type3,
            FontBBox=Array([0, 0, 600, 700]),
            FontMatrix=Array([0.001, 0, 0, 0.001, 0, 0]),
            CharProcs=shapes,
            FirstChar=32,
            LastChar=126,
            Widths=Array([600] * 95),
            Resources=Dictionary(),
            Encoding=Dictionary(Type=Name.Encoding, Differences=names),
        )
    )


def add_page(pdf, font, encode, spans=()):
    """`spans`: pairs of the letters shown and the letters that the file says are meant (ActualText)."""
    pdf.add_blank_page(page_size=(595, 842))
    page = pdf.pages[-1]
    page.Resources = Dictionary(Font=Dictionary(F1=font))
    rows = ''.join(f'<{encode(line)}> Tj T*\n' for line in LINES)
    for shown, meant in spans:
        meant = meant.encode('utf-16-be').hex()
        rows = rows.replace(
            encode(shown),
            f'> Tj /Span <</ActualText <FEFF{meant}>>> BDC <{encode(shown)}> Tj EMC <',
        )
    page.Contents = pdf.make_stream(f'BT /F1 13 Tf 72 740 Td 30 TL\n{rows}ET'.encode())


def wide(codes):
    return lambda line: ''.join(f'{codes[c]:04X}' for c in line)


def save(name, *fonts):
    """`fonts`: one per page, each as the arguments of composite_font."""
    pdf = pikepdf.new()
    for font in fonts:
        add_page(pdf, composite_font(pdf, **font), wide(font['codes']))
    pdf.save(FOLDER / f'{name}.pdf')


counted = {c: i + 1 for i, c in enumerate(CHARS)}
# "3" is glyph number 51, and 51 is also the code of the character "3"
same = {c: i + 100 for i, c in enumerate(CHARS)} | {'3': ord('3')}
unicode = {c: ord(c) for c in CHARS}
helvetica = pymupdf.Font('helv')
glyph_numbers = {c: helvetica.has_glyph(ord(c)) for c in CHARS}

save('same_code', {'codes': same, 'known': CHARS})
save('one_missing', {'codes': counted, 'known': set(CHARS) - {'4'}})
save('space_missing', {'codes': glyph_numbers, 'known': set(CHARS) - {' '}, 'compact': True})
save('no_table', {'codes': counted, 'known': ()})
save('second_page', {'codes': counted, 'known': CHARS}, {'codes': counted, 'known': ()})
save('unicode', {'codes': unicode, 'known': (), 'table': Name('/Identity-H')})
# The hidden text names another amount than the page shows, and a sign that InDesign writes for its indents
hidden = pikepdf.new()
add_page(
    hidden,
    composite_font(hidden, codes=counted, known=CHARS),
    wide(counted),
    spans=[('125,000', '925,000'), ('Junaid', '\b')],
)
hidden.save(FOLDER / 'hidden_text.pdf')
old = pikepdf.new()
add_page(old, bitmap_font(old), lambda line: line.encode().hex())
old.save(FOLDER / 'bitmap.pdf')
