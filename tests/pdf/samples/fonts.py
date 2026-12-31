"""
What fonts still tell about a word after the word is gone. In every file the word is the first text that is written in
the font, and it shares some of its letters with the text that stays. So both the letters that are left over and the
order of the letters that stay could give it away. See cases/fonts.mjs and checks/fonts.py.
Usage: fonts.py <samples folder>
"""

import io
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from font_outlines import named_letters, type1_font
from font_parts import (
    BOLD,
    REST,
    SANS,
    SECRET,
    TEXT,
    UPPER_LINE,
    DrawnFont,
    NumberedFont,
    Sheet,
    SimpleFont,
    bits,
    descriptor,
    finish,
    font_bytes,
    in_order,
    lines,
    outline,
    two_bytes,
)
from font_printers import (
    cairo,
    cairo_opentype,
    cairo_type1,
    libreoffice,
    libreoffice_opentype,
    pymupdf,
    pymupdf_html,
    reportlab,
)
from fontTools import subset
from fontTools.ttLib import TTFont, newTable
from make import Array, Dictionary, Name, String, make_field

FOLDER = Path(sys.argv[1])
CJK = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'


def truetype_first_use(sheet):
    finish(sheet, SimpleFont(sheet, TEXT, path=BOLD))


def win_ansi_font(sheet):
    base = NumberedFont(sheet, TEXT)
    data = font_bytes(base.ttf)
    codes = {c: c.encode('cp1252')[0] for c in base.letters}
    first, last = min(codes.values()), max(codes.values())
    widths = {codes[c]: width for c, width in base.widths.items()}
    base.font = sheet.add(
        Dictionary(
            Type=Name.Font,
            Subtype=Name.TrueType,
            BaseFont=Name('/ABCDEE+Sample'),
            FirstChar=first,
            LastChar=last,
            Widths=[widths.get(code, 0) for code in range(first, last + 1)],
            Encoding=Name.WinAnsiEncoding,
            FontDescriptor=descriptor(
                sheet, base.ttf, 'ABCDEE+Sample', 32, sheet.stream(data, Length1=len(data))
            ),
        )
    )
    base.show = lambda text: b'(' + text.encode('cp1252') + b')'
    return base


def truetype_win_ansi(sheet):
    finish(sheet, win_ansi_font(sheet))


def type0_first_use(sheet):
    base = NumberedFont(sheet, TEXT, keep_numbers=False)
    font, codes = in_order(base)
    data = font_bytes(font)
    program = sheet.stream(data, Length1=len(data))
    made = two_bytes(sheet, codes, base.widths, program, 'FontFile2', Name.CIDFontType2, base.ttf)
    finish(sheet, made)


def type0_full_numbers(sheet):
    base = NumberedFont(sheet, TEXT)
    data = font_bytes(base.ttf)
    program = sheet.stream(data, Length1=len(data))
    made = two_bytes(
        sheet,
        base.numbers,
        base.widths,
        program,
        'FontFile2',
        Name.CIDFontType2,
        base.ttf,
        CIDSet=sheet.stream(bits([0, *base.numbers.values()])),
    )
    finish(sheet, made)


def type0_with_map(sheet):
    base = NumberedFont(sheet, TEXT, keep_numbers=False)
    font, numbers = in_order(base)
    data = font_bytes(font)
    codes = {c: ord(c) for c in base.letters}
    table = bytearray(2 * 256)
    for letter, code in codes.items():
        table[2 * code : 2 * code + 2] = numbers[letter].to_bytes(2)
    program = sheet.stream(data, Length1=len(data))
    made = two_bytes(
        sheet,
        codes,
        base.widths,
        program,
        'FontFile2',
        Name.CIDFontType2,
        base.ttf,
        gids=bytes(table),
    )
    finish(sheet, made)


def one_file_for_two_fonts(sheet):
    """Word does this: one font for letters of Latin 1 and one with two bytes for all others, in the same file."""
    text = TEXT + 'żół'
    base = NumberedFont(sheet, text)
    data = font_bytes(base.ttf)
    program = sheet.stream(data, Length1=len(data))
    made = two_bytes(
        sheet, base.numbers, base.widths, program, 'FontFile2', Name.CIDFontType2, base.ttf
    )
    simple = Dictionary(
        Type=Name.Font,
        Subtype=Name.TrueType,
        BaseFont=Name('/AAAAAH+Sample'),
        FirstChar=32,
        LastChar=126,
        Widths=[base.widths.get(chr(code), 0) for code in range(32, 127)],
        Encoding=Name.WinAnsiEncoding,
        FontDescriptor=descriptor(sheet, base.ttf, 'AAAAAH+Sample', 32, program),
    )
    made.show = lambda text: b'(' + text.encode('cp1252') + b')'
    wide = made.font
    made.font = sheet.add(simple)
    page = finish(sheet, made)
    sheet.resource(page, 'Font', 'F3', wide)
    digits = ''.join(f'{base.numbers[c]:04X}' for c in 'żół')
    page.Contents = sheet.stream(
        page.Contents.read_bytes() + b' BT /F3 16 Tf 72 600 Td <' + digits.encode() + b'> Tj ET'
    )


def cff_names(sheet):
    finish(sheet, named_letters(sheet, TEXT)[0])


def cff_subroutines(sheet):
    finish(sheet, named_letters(sheet, TEXT, routines=True)[0])


def cff_numbers(sheet):
    base = NumberedFont(sheet, TEXT, path=CJK)
    names = base.ttf.getBestCmap()
    codes = {c: int(names[ord(c)].removeprefix('cid')) for c in base.letters}
    base.sheet = sheet
    font = TTFont(CJK, fontNumber=0)
    options = subset.Options(notdef_outline=True, hinting=False, desubroutinize=False)
    tool = subset.Subsetter(options)
    tool.populate(text=TEXT)
    tool.subset(font)
    program = sheet.stream(font.getTableData('CFF '), Subtype=Name.CIDFontType0C)
    made = two_bytes(
        sheet,
        codes,
        base.widths,
        program,
        'FontFile3',
        Name.CIDFontType0,
        font,
        CIDSet=sheet.stream(bits([0, *codes.values()])),
    )
    finish(sheet, made)


def opentype(sheet):
    made, font = named_letters(sheet, TEXT)
    font['name'] = newTable('name')
    font['name'].names = []
    out = io.BytesIO()
    font.save(out)
    made.font.FontDescriptor.FontFile3 = sheet.stream(out.getvalue(), Subtype=Name.OpenType)
    finish(sheet, made)


def type1(sheet):
    finish(sheet, type1_font(sheet, TEXT))


def type3(sheet):
    def draw(letter):
        drawing, width = outline(SANS, letter)
        return drawing + b'\nf', width

    font = DrawnFont(sheet, TEXT, draw, first=33)
    # The names of the drawings say nothing, but their numbers follow the text.
    names = {str(name): Name(f'/a{i}') for i, name in enumerate(font.font.Encoding.Differences[1:])}
    drawings = {str(names[str(key)]): value for key, value in font.font.CharProcs.items()}
    font.font.CharProcs = Dictionary(drawings)
    font.font.Encoding.Differences = Array([33, *names.values()])
    finish(sheet, font)


def two_pages(sheet):
    font = SimpleFont(sheet, TEXT + 'Second page with a box for the job', path=BOLD)
    finish(sheet, font)
    page = sheet.page(
        b'BT /F2 16 Tf 72 700 Td ' + font.show('Second page with a box for the job') + b' Tj ET',
    )
    sheet.resource(page, 'Font', 'F2', font.font)


def in_a_form(sheet):
    font = SimpleFont(sheet, TEXT, path=BOLD)
    form = sheet.form(lines(font.show), Resources=Dictionary(Font=Dictionary(F2=font.font)))
    page = sheet.page(b'q /X1 Do Q')
    sheet.resource(page, 'XObject', 'X1', form)
    sheet.cover(*UPPER_LINE)


def in_a_field(sheet):
    """The word is the value of a text field, the font belongs to the form and to a second field."""
    font = SimpleFont(sheet, TEXT, path=BOLD)
    page = sheet.page(b'')
    fields = []
    for i, text in enumerate([SECRET, REST[0]]):
        y = 700 - 60 * i
        look = sheet.form(
            b'/Tx BMC q BT /F2 14 Tf 2 6 Td ' + font.show(text) + b' Tj ET Q EMC',
            box=(0, 0, 420, 22),
            Resources=Dictionary(Font=Dictionary(F2=font.font)),
        )
        fields.append(
            sheet.add(
                Dictionary(
                    Type=Name.Annot,
                    Subtype=Name.Widget,
                    FT=Name.Tx,
                    T=String(f'field{i}'),
                    V=String(text),
                    Rect=[72, y, 492, y + 22],
                    F=4,
                    P=page,
                    DA=String('/F2 14 Tf 0 g'),
                    AP=Dictionary(N=look),
                )
            )
        )
    page.Annots = Array(fields)
    sheet.pdf.Root.AcroForm = Dictionary(
        Fields=Array(fields),
        DR=Dictionary(Font=Dictionary(F2=font.font)),
        DA=String('/F2 14 Tf 0 g'),
    )
    sheet.cover(66, 692, 500, 728)


# Letters that are put together from others

ACCENTED = ('Žörvàq Ëltîx', 'Crème brûlée après midi, déjà vu', 'Über den Höhen')


def parts_truetype(sheet):
    finish(sheet, SimpleFont(sheet, ''.join(ACCENTED), path=SANS), ACCENTED)


def parts_cff(sheet):
    finish(sheet, named_letters(sheet, ''.join(ACCENTED))[0], ACCENTED)


def parts_type1(sheet):
    finish(sheet, type1_font(sheet, ''.join(ACCENTED)), ACCENTED)


def drawn_with_text(sheet):
    """Every letter of the font shows a letter of another font, which is numbered in the same order."""
    inner = SimpleFont(sheet, TEXT, path=BOLD)

    def draw(letter):
        return b'BT /F1 1000 Tf ' + inner.show(letter) + b' Tj ET', inner.widths[letter]

    font = DrawnFont(sheet, TEXT, draw, first=33)
    font.font.Resources = Dictionary(Font=Dictionary(F1=inner.font))
    finish(sheet, font)


# Fonts that stay as they are


def font_for_typing(sheet):
    """A form field uses a font with the usual codes, which has only some letters."""
    font = win_ansi_font(sheet)
    page = finish(sheet, font)
    look = sheet.form(
        b'/Tx BMC q BT /F2 14 Tf 2 6 Td ' + font.show('may file') + b' Tj ET Q EMC',
        box=(0, 0, 200, 22),
        Resources=Dictionary(Font=Dictionary(F2=font.font)),
    )
    field = make_field(
        sheet.pdf,
        page,
        (72, 500, 272, 522),
        look,
        FT=Name.Tx,
        T=String('answer'),
        V=String('may file'),
        DA=String('/F2 14 Tf 0 g'),
    )
    sheet.pdf.Root.AcroForm = Dictionary(
        Fields=Array([field]), DR=Dictionary(Font=Dictionary(F2=font.font))
    )


def damaged(sheet):
    """Half of the font file is missing. The other font of the page is sound."""
    broken, sound = SimpleFont(sheet, TEXT, path=SANS), SimpleFont(sheet, TEXT, path=BOLD)
    program = broken.font.FontDescriptor.FontFile2
    program.write(program.read_bytes()[: int(program.Length1) // 2])
    page = finish(sheet, broken)
    more = b' BT /F3 16 Tf 72 600 Td ' + sound.show('The claim is settled') + b' Tj ET'
    page.Contents = sheet.stream(page.Contents.read_bytes() + more)
    sheet.resource(page, 'Font', 'F3', sound.font)


def public_table(sheet):
    """The codes are UTF-16, and lead to the glyphs by a table for Japanese that every program has."""
    base = NumberedFont(sheet, TEXT, keep_numbers=False)
    font, numbers = in_order(base)
    data = font_bytes(font)
    cids = {c: ord(c) - 31 for c in base.letters}  # so the table says for the usual letters
    glyphs = bytearray(2 * 128)
    for letter, cid in cids.items():
        glyphs[2 * cid : 2 * cid + 2] = numbers[letter].to_bytes(2)
    made = two_bytes(
        sheet,
        cids,
        base.widths,
        sheet.stream(data, Length1=len(data)),
        'FontFile2',
        Name.CIDFontType2,
        base.ttf,
        gids=bytes(glyphs),
    )
    made.font.Encoding = Name('/UniJIS-UTF16-H')
    made.font.DescendantFonts[0].CIDSystemInfo = Dictionary(
        Registry=String('Adobe'), Ordering=String('Japan1'), Supplement=2
    )
    del made.font.ToUnicode
    made.show = lambda text: b'<' + text.encode('utf-16-be').hex().encode() + b'>'
    finish(sheet, made)
    page = sheet.page(lines(made.show, REST))
    sheet.resource(page, 'Font', 'F2', made.font)


SAMPLES = [
    truetype_first_use,
    truetype_win_ansi,
    type0_first_use,
    type0_full_numbers,
    type0_with_map,
    one_file_for_two_fonts,
    cff_names,
    cff_numbers,
    cff_subroutines,
    opentype,
    type1,
    type3,
    two_pages,
    in_a_form,
    in_a_field,
    libreoffice,
    libreoffice_opentype,
    cairo,
    cairo_opentype,
    cairo_type1,
    pymupdf,
    pymupdf_html,
    reportlab,
    parts_truetype,
    parts_cff,
    parts_type1,
    drawn_with_text,
    font_for_typing,
    damaged,
    public_table,
]

for draw_sample in SAMPLES:
    sample = Sheet()
    draw_sample(sample)
    sample.save(FOLDER, 'font_' + draw_sample.__name__)
