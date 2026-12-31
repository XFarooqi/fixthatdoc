"""Fonts with PostScript outlines for the samples of fonts.py: CFF and Type 1."""

import unicodedata

from font_parts import SERIF, descriptor
from fontTools import agl
from fontTools.cffLib import SubrsIndex
from fontTools.fontBuilder import FontBuilder
from fontTools.misc.eexec import encrypt
from fontTools.misc.psCharStrings import T1CharString, T2CharString
from fontTools.pens.basePen import BasePen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.ttLib import TTFont
from make import Dictionary, Name, String

# Accents by the mark that Unicode uses: the sign for it, and its code in the standard encoding
ACCENTS = {
    '\u0300': ('`', 193),
    '\u0301': ('´', 194),
    '\u0302': ('ˆ', 195),
    '\u0308': ('¨', 200),
    '\u030c': ('ˇ', 207),
}
RAISED = 0.18  # of the font size, for an accent over a capital letter


def parts_of(letter):
    """The letter and the sign that an accented letter is put together from."""
    base, *marks = unicodedata.normalize('NFD', letter)
    return [base, ACCENTS[marks[0]][0]] if marks else []


def with_parts(letters):
    parts = [part for letter in letters for part in parts_of(letter)]
    return list(dict.fromkeys([*letters, *parts]))


def put_together(letter, width_of, size):
    """How far the accent is moved, and the codes of both parts."""
    base, sign = parts_of(letter)
    code = next(code for accent, code in ACCENTS.values() if accent == sign)
    across = round((width_of(base) - width_of(sign)) / 2)
    return [across, round(RAISED * size) if base.isupper() else 0, ord(base), code]


def cff_font(letters, names, path=SERIF, routines=False):
    """A bare CFF font with these letters in this order: (its bytes, widths, the full font)"""
    source = TTFont(path)
    glyphs, table = source.getGlyphSet(), source.getBestCmap()
    strings, widths, pieces = {}, {}, []
    for name, glyph in [
        ('.notdef', '.notdef'),
        *((agl.UV2AGL[ord(c)], table[ord(c)]) for c in with_parts(letters)),
    ]:
        pen = T2CharStringPen(source['hmtx'][glyph][0], glyphs)
        glyphs[glyph].draw(pen)
        string = pen.getCharString()
        if routines and name != '.notdef' and len(string.program) > 12:
            # All after the first two operators goes into a subroutine of its own.
            cut = [i for i, item in enumerate(string.program) if isinstance(item, str)][1] + 1
            pieces.append(string.program[cut:-1] + ['return'])
            string.program = [*string.program[:cut], len(pieces) - 1 - 107, 'callsubr', 'endchar']
        strings[name], widths[name] = string, source['hmtx'][glyph]
    for letter in filter(parts_of, letters):
        size = source['head'].unitsPerEm
        place = put_together(letter, lambda c: source['hmtx'][table[ord(c)]][0], size)
        strings[names[letter]].program = [widths[names[letter]][0], *place, 'endchar']
    builder = FontBuilder(source['head'].unitsPerEm, isTTF=False)
    builder.setupGlyphOrder([*strings])
    builder.setupCharacterMap({})
    builder.setupHorizontalMetrics(widths)
    builder.setupHorizontalHeader(ascent=1825, descent=-443)
    unit = 1 / source['head'].unitsPerEm
    builder.setupCFF('Sample', {'FontMatrix': [unit, 0, 0, unit, 0, 0]}, strings, {})
    head = builder.font['head']
    head.created = head.modified = 0  # the same file every time
    if pieces:
        private = builder.font['CFF '].cff[0].Private
        private.Subrs = SubrsIndex()
        for program in pieces:
            private.Subrs.append(T2CharString(program=program, private=private))
        for string in strings.values():
            string.private = private
    scaled = {c: round(widths[names[c]][0] * unit * 1000, 2) for c in letters}
    return builder.font, scaled, source


def named_letters(sheet, text, **options):
    """A simple font with PostScript outlines: codes and glyphs in the order of first use."""
    letters = list(dict.fromkeys(text))
    names = {c: agl.UV2AGL[ord(c)] for c in letters}
    font, widths, source = cff_font(letters, names, **options)
    codes = {c: 33 + i for i, c in enumerate(letters)}
    program = sheet.stream(font.getTableData('CFF '), Subtype=Name.Type1C)
    char_set = String(''.join('/' + name for name in font.getGlyphOrder()[1:]))

    class Font:
        show = staticmethod(lambda text: b'<' + bytes(codes[c] for c in text).hex().encode() + b'>')

    made = Font()
    made.font = sheet.add(
        Dictionary(
            Type=Name.Font,
            Subtype=Name.Type1,
            BaseFont=Name('/AAAAAI+Sample'),
            FirstChar=33,
            LastChar=32 + len(letters),
            Widths=[widths[c] for c in letters],
            Encoding=Dictionary(
                Type=Name.Encoding, Differences=[33, *(Name('/' + names[c]) for c in letters)]
            ),
            FontDescriptor=descriptor(
                sheet, source, 'AAAAAI+Sample', 4, program, 'FontFile3', CharSet=char_set
            ),
        )
    )
    return made, font


def type1_program(letters, names, path=SERIF, first=33):
    """A Type 1 font file, written by hand: (clear part, encrypted part, widths, the full font)"""
    source = TTFont(path)
    glyphs, table = source.getGlyphSet(), source.getBestCmap()
    scale = 1000 / source['head'].unitsPerEm

    class Pen(BasePen):
        def __init__(self):
            super().__init__(glyphs)
            self.program, self.place = [], (0, 0)

        def steps(self, *points):
            for x, y in points:
                x, y = round(x * scale), round(y * scale)
                self.program += [x - self.place[0], y - self.place[1]]
                self.place = (x, y)

        def _moveTo(self, point):
            self.steps(point)
            self.program.append('rmoveto')

        def _lineTo(self, point):
            self.steps(point)
            self.program.append('rlineto')

        def _curveToOne(self, first, second, end):
            self.steps(first, second, end)
            self.program.append('rrcurveto')

        def _closePath(self):
            self.program.append('closepath')

    def packed(program):
        string = T1CharString(program=program)
        string.compile()
        return encrypt(b'\0\0\0\0' + string.bytecode, 4330)[0]

    drawings, routines, widths = {'.notdef': packed([0, 250, 'hsbw', 'endchar'])}, [], {}
    usual = [[3, 0, 'callothersubr', 'pop', 'pop', 'setcurrentpoint', 'return']]
    usual += [[0, 1, 'callothersubr', 'return'], [0, 2, 'callothersubr', 'return'], ['return']]
    for letter in with_parts(letters):
        name = agl.UV2AGL[ord(letter)]
        pen = Pen()
        glyphs[table[ord(letter)]].draw(pen)
        widths[letter] = round(source['hmtx'][table[ord(letter)]][0] * scale)
        # The first half of the outline is a subroutine.
        ends = [i + 1 for i, item in enumerate(pen.program) if isinstance(item, str)]
        body = pen.program
        if len(ends) > 4:
            cut = ends[len(ends) // 2]
            routines.append([*body[:cut], 'return'])
            body = [len(usual) + len(routines) - 1, 'callsubr', *body[cut:]]
        drawings[name] = packed([0, widths[letter], 'hsbw', *body, 'endchar'])
    for letter in filter(parts_of, letters):
        place = put_together(letter, widths.get, 1000)
        drawings[names[letter]] = packed([0, widths[letter], 'hsbw', 0, *place, 'seac'])
    routines = [packed(program) for program in usual + routines]
    coding = ''.join(f'dup {first + i} /{names[c]} put\n' for i, c in enumerate(letters))
    clear = f"""%!PS-AdobeFont-1.0: Sample 001.000
11 dict begin
/FontInfo 1 dict dup begin /FullName (Sample) readonly def end readonly def
/FontName /AAAAAJ+Sample def
/PaintType 0 def
/FontType 1 def
/FontMatrix [0.001 0 0 0.001 0 0] readonly def
/Encoding 256 array
0 1 255 {{1 index exch /.notdef put}} for
{coding}readonly def
/FontBBox {{-200 -300 1200 1000}} readonly def
currentdict end
currentfile eexec
""".encode()
    secret = b'dup /Private 9 dict dup begin\n/RD {string currentfile exch readstring pop} executeonly def\n'
    secret += b'/ND {noaccess def} executeonly def\n/NP {noaccess put} executeonly def\n'
    secret += b'/BlueValues [] def\n/MinFeature {16 16} def\n/password 5839 def\n/lenIV 4 def\n'
    secret += b'/Subrs %d array\n' % len(routines)
    secret += b''.join(b'dup %d %d RD %s NP\n' % (i, len(r), r) for i, r in enumerate(routines))
    secret += b'ND\n2 index /CharStrings %d dict dup begin\n' % len(drawings)
    secret += b''.join(b'/%s %d RD %s ND\n' % (n.encode(), len(d), d) for n, d in drawings.items())
    secret += b'end\nend\nreadonly put\nnoaccess put\ndup /FontName get exch definefont pop\n'
    secret += b'mark currentfile closefile\n'
    return clear, encrypt(b'\0\0\0\0' + secret, 55665)[0], widths, source


END_OF_TYPE1 = (b'0' * 64 + b'\n') * 8 + b'cleartomark\n'


def type1_font(sheet, text):
    letters = list(dict.fromkeys(text))
    names = {c: agl.UV2AGL[ord(c)] for c in letters}
    clear, secret, widths, source = type1_program(letters, names)
    data = clear + secret + END_OF_TYPE1
    program = sheet.stream(data, Length1=len(clear), Length2=len(secret), Length3=len(END_OF_TYPE1))
    codes = {c: 33 + i for i, c in enumerate(letters)}

    class Font:
        show = staticmethod(lambda text: b'<' + bytes(codes[c] for c in text).hex().encode() + b'>')

    made = Font()
    made.font = sheet.add(
        Dictionary(
            Type=Name.Font,
            Subtype=Name.Type1,
            BaseFont=Name('/AAAAAJ+Sample'),
            FirstChar=33,
            LastChar=32 + len(letters),
            Widths=[widths[c] for c in letters],
            FontDescriptor=descriptor(
                sheet,
                source,
                'AAAAAJ+Sample',
                4,
                program,
                'FontFile',
                CharSet=String(''.join('/' + agl.UV2AGL[ord(c)] for c in with_parts(letters))),
            ),
        )
    )
    return made
