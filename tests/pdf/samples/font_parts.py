"""Fonts for the samples of fonts.py, made so that their tables follow the order in which a text uses its letters."""

import io

import pikepdf
from fontTools import subset as subsetter
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
from make import Dictionary, Name, String, new_page, save

FONTS = '/usr/share/fonts/truetype/liberation/Liberation'
SANS = FONTS + 'Sans-Regular.ttf'
BOLD = FONTS + 'Sans-Bold.ttf'
SERIF = FONTS + 'Serif-Regular.ttf'

# The first text of every sample is a word that will be covered, the others stay.
SECRET = 'Vorquam Zeltix'
REST = ['The claim is settled in time and a letter follows.', 'All others may read the file.']
TEXT = SECRET + ''.join(REST)
UPPER_LINE = (66, 692, 330, 718)


class Sheet:
    """One sample file, and the boxes that a case puts on it."""

    def __init__(self):
        self.pdf = pikepdf.new()
        self.boxes = []
        self.data = None  # bytes, when another program has made the file

    def page(self, content=b''):
        return new_page(self.pdf, content.decode('latin1'))

    def stream(self, data, **keys):
        return self.pdf.make_stream(data, **keys)

    def add(self, thing):
        """Makes an object that others can refer to."""
        return self.pdf.make_indirect(thing)

    def resource(self, page, kind, key, thing):
        kind = '/' + kind
        if kind not in page.Resources:
            page.Resources[kind] = Dictionary()
        page.Resources[kind]['/' + key] = thing

    def form(self, content, box=(0, 0, 595, 842), **keys):
        return self.stream(content, Type=Name.XObject, Subtype=Name.Form, BBox=[*box], **keys)

    def cover(self, *rectangle, page=0):
        self.boxes.append((page, rectangle))

    def save(self, folder, name):
        if self.data:
            self.pdf = pikepdf.open(io.BytesIO(self.data))
            for key in ('/Info', '/ID'):  # the time, which would make every file another one
                if key in self.pdf.trailer:
                    del self.pdf.trailer[key]
            if '/Metadata' in self.pdf.Root:
                del self.pdf.Root['/Metadata']
        save(self.pdf, folder, name, boxes={'secret': self.boxes})


def to_unicode(names):
    """A ToUnicode map: { code as hexadecimal digits: text }"""
    width = len(next(iter(names), '00'))
    lines = [
        '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
        '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
        '/CMapName /Adobe-Identity-UCS def /CMapType 2 def',
        '1 begincodespacerange <' + '0' * width + '> <' + 'F' * width + '> endcodespacerange',
    ]
    entries = [
        '<{}> <{}>'.format(code, text.encode('utf-16-be').hex().upper())
        for code, text in names.items()
    ]
    for start in range(0, len(entries), 100):
        part = entries[start : start + 100]
        lines += [f'{len(part)} beginbfchar', *part, 'endbfchar']
    lines += ['endcmap CMapName currentdict /CMap defineresource pop end end']
    return '\n'.join(lines).encode()


def subset(path, text, number=0):
    """A font with nothing but these letters, and its table { character: glyph name }."""
    options = subsetter.Options()
    options.name_IDs, options.layout_features, options.hinting = [], [], False
    options.notdef_outline, options.glyph_names = True, True
    options.drop_tables += ['GSUB', 'GPOS', 'GDEF', 'kern', 'FFTM', 'DSIG', 'meta', 'BASE', 'STAT']
    font = TTFont(path, fontNumber=number, recalcTimestamp=False)
    tool = subsetter.Subsetter(options)
    tool.populate(text=text)
    tool.subset(font)
    return font, font.getBestCmap()


def descriptor(sheet, font, name, flags, program, key='FontFile2', **more):
    scale = 1000 / font['head'].unitsPerEm
    head, lines = font['head'], font['hhea']
    return sheet.add(
        Dictionary(
            Type=Name.FontDescriptor,
            FontName=Name('/' + name),
            Flags=flags,
            FontBBox=[round(v * scale) for v in (head.xMin, head.yMin, head.xMax, head.yMax)],
            ItalicAngle=0,
            Ascent=round(lines.ascent * scale),
            Descent=round(lines.descent * scale),
            CapHeight=700,
            StemV=80,
            **{key: program},
            **more,
        )
    )


def font_bytes(font):
    out = io.BytesIO()
    font.save(out)
    return out.getvalue()


class SimpleFont:
    """A TrueType font with one byte for each letter. The codes are given in the order in which the letters are
    first used, as macOS, Cairo and many print drivers do it."""

    def __init__(self, sheet, text, path=SANS, name='AAAAAB+Sample', first=33, unicode=True):
        letters = list(dict.fromkeys(text))
        self.codes = {letter: first + i for i, letter in enumerate(letters)}
        font, names = subset(path, ''.join(letters))
        table = newTable('cmap')
        table.tableVersion, table.tables = 0, []
        for platform, kind, base in ((1, 0, 0), (3, 0, 0xF000)):
            part = CmapSubtable.newSubtable(4 if platform == 3 else 6)
            part.platformID, part.platEncID, part.language = platform, kind, 0
            part.cmap = {base + code: names[ord(letter)] for letter, code in self.codes.items()}
            table.tables.append(part)
        scale = 1000 / font['head'].unitsPerEm
        self.widths = {c: round(font['hmtx'][names[ord(c)]][0] * scale, 3) for c in letters}
        font['cmap'] = table
        data = font_bytes(font)
        program = sheet.stream(data, Length1=len(data))
        self.font = Dictionary(
            Type=Name.Font,
            Subtype=Name.TrueType,
            BaseFont=Name('/' + name),
            FirstChar=first,
            LastChar=first + len(letters) - 1,
            Widths=[self.widths[letter] for letter in letters],
            FontDescriptor=descriptor(sheet, font, name, 4, program),
        )
        if unicode:
            names = {f'{code:02X}': letter for letter, code in self.codes.items()}
            self.font.ToUnicode = sheet.stream(to_unicode(names))
        self.font = sheet.add(self.font)

    def encode(self, text):
        return bytes(self.codes[letter] for letter in text)

    def show(self, text):
        return b'<' + self.encode(text).hex().upper().encode() + b'>'

    def width(self, text, size):
        return sum(self.widths[letter] for letter in text) * size / 1000


def outline(path, letter):
    """The outline of a letter as operators of a content stream, 1000 units for the font size, and its width."""
    font = TTFont(path)
    scale = 1000 / font['head'].unitsPerEm
    lines = []

    class Pen(BasePen):
        def write(self, operator, *points):
            numbers = ' '.join(f'{round(v * scale, 2):g}' for point in points for v in point)
            lines.append(f'{numbers} {operator}')

        def _moveTo(self, point):
            self.write('m', point)

        def _lineTo(self, point):
            self.write('l', point)

        def _curveToOne(self, first, second, end):
            self.write('c', first, second, end)

        def _closePath(self):
            lines.append('h')

    name = font.getBestCmap()[ord(letter)]
    glyphs = font.getGlyphSet()
    glyphs[name].draw(Pen(glyphs))
    return '\n'.join(lines).encode(), round(font['hmtx'][name][0] * scale, 2)


class DrawnFont:
    """A Type 3 font: every letter is a small drawing. draw(letter) returns its operators and its width."""

    def __init__(
        self, sheet, text, draw, matrix=(0.001, 0, 0, 0.001, 0, 0), first=65, unicode=True, **keys
    ):
        letters = list(dict.fromkeys(text))
        self.codes = {letter: first + i for i, letter in enumerate(letters)}
        drawings = {letter: draw(letter) for letter in letters}
        self.widths = {letter: width for letter, (_, width) in drawings.items()}
        self.font = Dictionary(
            Type=Name.Font,
            Subtype=Name.Type3,
            FontBBox=[0, 0, 0, 0],
            FontMatrix=[*matrix],
            CharProcs=Dictionary(
                {
                    '/' + self.name(letter): sheet.stream(b'%g 0 d0\n' % width + drawing)
                    for letter, (drawing, width) in drawings.items()
                }
            ),
            Encoding=Dictionary(
                Type=Name.Encoding,
                Differences=[first, *(Name('/' + self.name(letter)) for letter in letters)],
            ),
            FirstChar=first,
            LastChar=first + len(letters) - 1,
            Widths=[self.widths[letter] for letter in letters],
            Resources=Dictionary(),
            **keys,
        )
        if unicode:
            names = {f'{code:02X}': letter for letter, code in self.codes.items()}
            self.font.ToUnicode = sheet.stream(to_unicode(names))
        self.font = sheet.add(self.font)

    @staticmethod
    def name(letter):
        return letter if letter.isalpha() and letter.isascii() else f'uni{ord(letter):04X}'

    encode, show = SimpleFont.encode, SimpleFont.show


class NumberedFont:
    """A font made from a full one: glyphs(font, letters) chooses which glyph gets which number."""

    def __init__(self, sheet, text, path=BOLD, keep_numbers=True, name='AAAAAG+Sample', number=0):
        self.letters = list(dict.fromkeys(text))
        options = subsetter.Options(retain_gids=keep_numbers, notdef_outline=True, hinting=False)
        options.drop_tables += ['GSUB', 'GPOS', 'GDEF', 'kern', 'DSIG', 'meta']
        options.name_IDs, options.layout_features, options.glyph_names = [], [], False
        font = TTFont(path, fontNumber=number, recalcTimestamp=False)
        names = font.getBestCmap()
        self.numbers = {c: font.getGlyphID(names[ord(c)]) for c in self.letters}
        tool = subsetter.Subsetter(options)
        tool.populate(text=''.join(self.letters))
        tool.subset(font)
        self.ttf, self.name, self.sheet = font, name, sheet
        scale = 1000 / font['head'].unitsPerEm
        metrics = font['hmtx'].metrics
        self.widths = {c: round(metrics[names[ord(c)]][0] * scale) for c in self.letters}


def two_bytes(
    sheet, codes, widths, program, key, kind, source, name='AAAAAH+Sample', gids=None, **more
):
    """A Type 0 font: { letter: code }, { letter: width } and the font file."""

    class Font:
        pass

    font = Font()
    font.codes = codes
    entries = []
    for letter in sorted(codes, key=codes.get):
        entries += [codes[letter], [widths[letter]]]
    lower = Dictionary(
        Type=Name.Font,
        Subtype=kind,
        BaseFont=Name('/' + name),
        CIDSystemInfo=Dictionary(
            Registry=String('Adobe'), Ordering=String('Identity'), Supplement=0
        ),
        DW=1000,
        W=entries,
        FontDescriptor=descriptor(sheet, source, name, 4, program, key, **more),
    )
    if kind == Name.CIDFontType2:
        lower.CIDToGIDMap = Name.Identity if gids is None else sheet.stream(gids)
    font.font = sheet.add(
        Dictionary(
            Type=Name.Font,
            Subtype=Name.Type0,
            BaseFont=Name('/' + name),
            Encoding=Name('/Identity-H'),
            DescendantFonts=[sheet.add(lower)],
            ToUnicode=sheet.stream(to_unicode({f'{n:04X}': c for c, n in codes.items()})),
        )
    )
    font.show = lambda text: b'<' + b''.join(b'%04X' % codes[c] for c in text) + b'>'
    return font


def bits(numbers):
    table = bytearray(max(numbers) // 8 + 1)
    for number in numbers:
        table[number // 8] |= 0x80 >> number % 8
    return bytes(table)


def in_order(base):
    """Builds the font file again with its glyphs in the order in which the letters are first used."""
    font = base.ttf
    names = font.getBestCmap()
    order = ['.notdef', *(names[ord(c)] for c in base.letters)]
    source = TTFont(io.BytesIO(font_bytes(font)), recalcTimestamp=False)
    order += [name for name in source.getGlyphOrder() if name not in order]
    table = source['glyf']
    table.glyphs = {name: table[name] for name in order}
    source.setGlyphOrder(order)
    table.glyphOrder = order
    source['post'].formatType = 3
    return source, {c: i + 1 for i, c in enumerate(base.letters)}


def lines(show, texts=(SECRET, *REST), size=16):
    content = b'BT /%s %d Tf 72 700 Td 30 TL ' % (b'F2', size)
    return content + b' '.join(show(line) + b' Tj T*' for line in texts) + b' ET'


def finish(sheet, font, texts=(SECRET, *REST)):
    """A page with all lines in one font and a box over the first."""
    page = sheet.page(lines(font.show, texts))
    sheet.resource(page, 'Font', 'F2', font.font)
    sheet.cover(*UPPER_LINE)
    return page
