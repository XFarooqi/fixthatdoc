"""
What the fonts of a file know. A font that was rebuilt after a redaction may know the letters that the file shows, and
nothing else: problems_of(path) gives every table that knows more, every gap in a numbering, and every order that does
not come from the letters themselves. Read with pikepdf and fontTools, which the app does not use.
"""

import io
import re
import unicodedata
from collections import defaultdict

import pikepdf
from fontTools import agl
from fontTools.cffLib import CFFFontSet
from fontTools.encodings.StandardEncoding import StandardEncoding
from fontTools.misc.psCharStrings import SimpleT2Decompiler
from fontTools.t1Lib import T1Font
from fontTools.ttLib import TTFont
from pikepdf import Array, Dictionary, Name, Stream, String

SHOWS = {'Tj', 'TJ', "'", '"'}
SPACE = 32
FIXED_SPACE = 160  # the same letter for a font
USUAL_PIECES = 4  # of a Type 1 font. They are the same in all fonts


def problems_of(path):
    with pikepdf.open(path) as pdf:
        fonts = shown_fonts(pdf)
        problems = [f'{name}: {problem}' for name, font in fonts for problem in font.problems()]
        every = [item for item in pdf.objects if isinstance(item, Dictionary)]
        known = {font.dict.objgen for _, font in fonts}
        unused = [
            item for item in every if item.get('/Type') == Name.Font and item.objgen not in known
        ]
        inner = {
            part.objgen
            for item in every
            if '/DescendantFonts' in item
            for part in item['/DescendantFonts']
        }
        problems += [
            f'{item.get("/BaseFont")} is in the file, but nothing shows it'
            for item in unused
            if item.objgen not in inner and '/FontDescriptor' in item
        ]
        return problems


def names_of(path):
    """The names of all fonts with a program in the file."""
    with pikepdf.open(path) as pdf:
        return {
            str(item['/FontName'])[1:]
            for item in pdf.objects
            if isinstance(item, Dictionary) and '/FontName' in item
        }


# ---------- which codes are shown


def shown_fonts(pdf):
    """[(name, Font)] with the codes that the drawing instructions of the whole file show."""
    fonts, codes, done = {}, defaultdict(set), set()

    def follow(stream, resources):
        key = (stream.objgen if isinstance(stream, Stream) else None, resources.objgen)
        if key in done and key != (None, (0, 0)):
            return
        done.add(key)
        font = None
        for operands, operator in pikepdf.parse_content_stream(stream):
            if str(operator) == 'Tf':
                font = resources['/Font'][str(operands[0])]
                fonts[font.objgen] = font
            elif str(operator) in SHOWS:
                for string in strings_in(operands):
                    codes[font.objgen] |= codes_in(font, bytes(string))
            elif str(operator) == 'Do':
                form = resources['/XObject'][str(operands[0])]
                if form.get('/Subtype') == Name.Form:
                    follow(form, form.get('/Resources', resources))

    for page in pdf.pages:
        follow(page, page.obj['/Resources'])
        for comment in page.obj.get('/Annots', []):
            look = comment.get('/AP', {}).get('/N')
            if isinstance(look, Stream):
                follow(look, look.get('/Resources', Dictionary()))
    for font in [font for font in fonts.values() if font['/Subtype'] == Name.Type3]:
        for drawing in font['/CharProcs'].values():
            follow(drawing, font.get('/Resources', Dictionary()))
    return [
        (str(font.get('/BaseFont', '/drawings'))[1:], Font(font, codes[key]))
        for key, font in fonts.items()
    ]


def strings_in(operands):
    for operand in operands:
        yield from (
            item
            for item in (operand if isinstance(operand, Array) else [operand])
            if isinstance(item, String)
        )


def codes_in(font, data):
    size = 2 if font['/Subtype'] == Name.Type0 else 1
    return {int.from_bytes(data[at : at + size]) for at in range(0, len(data), size)}


# ---------- what a font knows


def numbers_and_texts(stream):
    """The table for searching: { code: text }"""
    entries = stream.read_bytes().decode('latin1').split('beginbf', 1)[-1]
    pairs = re.findall(r'<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>', entries)
    return {int(code, 16): bytes.fromhex(text).decode('utf-16-be') for code, text in pairs}


class Font:
    def __init__(self, font, codes):
        self.dict, self.codes = font, codes
        self.inner = font['/DescendantFonts'][0] if '/DescendantFonts' in font else font
        self.descriptor = self.inner.get('/FontDescriptor', Dictionary())
        self.texts = numbers_and_texts(font['/ToUnicode']) if '/ToUnicode' in font else {}
        encoding = font.get('/Encoding')
        self.is_public = isinstance(encoding, Name) and self.inner is self.dict
        self.names = {}  # code -> name, as the font dictionary gives them
        changes = encoding.get('/Differences', []) if isinstance(encoding, Dictionary) else []
        code = 0
        for item in changes:
            if isinstance(item, Name):
                self.names[code] = str(item)[1:]
                code += 1
            else:
                code = int(item)

    def problems(self):
        yield from self.numbering()
        yield from more_than('the table for searching', self.texts, self.codes)
        yield from more_than('Differences', self.names, self.codes)
        yield from self.widths()
        yield from self.lists()
        if '/CharProcs' in self.dict:
            wanted = {'/' + self.names[code] for code in self.codes}
            yield from more_than('the drawings', self.dict['/CharProcs'].keys(), wanted)
        for key, read in (('FontFile', type1), ('FontFile2', truetype), ('FontFile3', compact)):
            if '/' + key in self.descriptor:
                yield from read(self, self.descriptor['/' + key].read_bytes())

    def numbering(self):
        """Codes are either known to everybody, or they are counted in the order of the alphabet."""
        if self.is_public:
            return
        codes = sorted(self.codes)
        letters = [code for code in codes if code != SPACE]
        if letters and letters[-1] - letters[0] >= len(codes):
            yield f'gaps in the codes {codes}'
        texts = [self.text_of(code) for code in letters if self.text_of(code) not in (None, ' ')]
        if not is_sorted(texts):
            yield f'the order of the codes says {"".join(texts)!r}'

    def text_of(self, code):
        if code in self.texts:
            return self.texts[code]
        name = self.names.get(code)
        return agl.toUnicode(name) or None if name else None

    def widths(self):
        if '/Widths' in self.dict:
            first = int(self.dict['/FirstChar'])
            widths = {first + i for i, width in enumerate(self.dict['/Widths']) if width}
            ends = {first, first + len(self.dict['/Widths']) - 1}
            yield from more_than('Widths', widths | ends, self.codes)
        numbers = set()
        items = [*self.inner.get('/W', [])]
        while items:
            first, second = int(items.pop(0)), items.pop(0)
            if isinstance(second, Array):
                numbers |= {first + i for i in range(len(second))}
            else:
                numbers |= set(range(first, int(second) + 1))
                items.pop(0)
        yield from more_than('W', numbers, self.codes)

    def lists(self):
        if '/CIDSet' in self.descriptor:
            data = self.descriptor['/CIDSet'].read_bytes()
            bits = {at for at in range(len(data) * 8) if data[at // 8] & 0x80 >> at % 8}
            yield from more_than('CIDSet', bits - {0}, self.codes)
        if isinstance(self.inner.get('/CIDToGIDMap'), Stream):
            data = self.inner['/CIDToGIDMap'].read_bytes()
            used = {at // 2 for at in range(0, len(data), 2) if any(data[at : at + 2])}
            yield from more_than('CIDToGIDMap', used, self.codes)
        if '/CharSet' in self.descriptor:
            names = set(str(self.descriptor['/CharSet']).split('/')[1:])
            wanted = {self.names[code] for code in self.codes if code in self.names}
            parts = {part for name in wanted for part in parts_of_accented(name)}
            if wanted:
                yield from more_than('CharSet', names, wanted | parts)


def is_sorted(texts):
    """A sign for "fi" can count as itself, or as its two letters."""
    letters = [unicodedata.normalize('NFKC', text) for text in texts]
    return texts == sorted(texts) or letters == sorted(letters)


def more_than(table, known, shown):
    left = sorted(set(known) - set(shown), key=str)
    if left:
        yield f'{table} knows {left}, which nothing shows'


def parts_of_accented(name):
    """The names of the two letters that an accented letter can be put together from."""
    signs = {
        '\u0300': 'grave',
        '\u0301': 'acute',
        '\u0302': 'circumflex',
        '\u0308': 'dieresis',
        '\u030c': 'caron',
    }
    base, *marks = unicodedata.normalize('NFD', agl.toUnicode(name) or ' ')
    return {base, *(signs.get(mark, '') for mark in marks)} if marks else set()


# ---------- font files


def truetype(font, data):
    program = TTFont(io.BytesIO(data))
    order = program.getGlyphOrder()
    glyphs = program['glyf']
    reached = {0}
    if font.inner is not font.dict:
        table = font.inner.get('/CIDToGIDMap')
        if isinstance(table, Stream):
            numbers = table.read_bytes()
            reached |= {int.from_bytes(numbers[2 * code : 2 * code + 2]) for code in font.codes}
        else:
            reached |= font.codes
    elif 'cmap' in program:
        texts = {ord(text) for text in map(font.text_of, font.codes) if text and len(text) == 1}
        if font.is_public:
            texts |= {ord(bytes([code]).decode('cp1252')) for code in font.codes}
        keys = font.codes | {0xF000 + code for code in font.codes} | texts
        if SPACE in texts:
            keys.add(FIXED_SPACE)
        for table in program['cmap'].tables:
            yield from more_than('cmap', table.cmap, keys)
            reached |= {order.index(name) for code, name in table.cmap.items() if code in keys}
    waiting = [*reached]
    while waiting:
        glyph = glyphs[order[waiting.pop()]]
        for name in glyph.getComponentNames(glyphs) if glyph.isComposite() else []:
            part = order.index(name)
            if part not in reached:
                reached.add(part)
                waiting.append(part)
    yield from more_than('the font file', range(len(order)), reached)
    yield from more_than('the font file', program.keys(), ALLOWED_TABLES)


ALLOWED_TABLES = {
    *('GlyphOrder', 'glyf', 'loca', 'head', 'hhea', 'hmtx', 'maxp', 'cmap', 'cvt ', 'fpgm', 'prep'),
}


def compact(font, data):
    """CFF, alone or in an OpenType file."""
    if data[:4] in (b'OTTO', b'\0\1\0\0'):
        data = TTFont(io.BytesIO(data)).getTableData('CFF ')
    fonts = CFFFontSet()
    fonts.decompile(io.BytesIO(data), None)
    top = fonts[0]
    order = top.charset
    if hasattr(top, 'ROS'):
        shown = {f'cid{code:05d}' for code in font.codes}
    else:
        coding = top.Encoding if isinstance(top.Encoding, list) else StandardEncoding
        shown = {font.names.get(code) or coding[code] for code in font.codes}
        shown |= {part for name in shown for part in parts_of_accented(name)}
        coded = {code for code, name in enumerate(coding) if name != '.notdef'}
        if isinstance(top.Encoding, list):
            yield from more_than('the codes in the font file', coded, font.codes)
        texts = [agl.toUnicode(name) for name in order if name in font.names.values()]
        if not is_sorted(texts):
            yield f'the order of the font file says {"".join(texts)!r}'
    yield from more_than('the font file', order, shown | {'.notdef'})
    letters = {top.CharStrings[name] for name in order}
    private = [part.Private for part in top.FDArray] if hasattr(top, 'FDArray') else [top.Private]
    pieces = sum(len(getattr(part, 'Subrs', [])) for part in private) + len(fonts.GlobalSubrs)
    called = set()
    for letter in letters:
        called |= pieces_called(letter, fonts.GlobalSubrs)
    if pieces > len(called):
        yield f'{pieces - len(called)} subroutines that no letter calls'


def pieces_called(letter, shared):
    called = set()
    own = getattr(letter.private, 'Subrs', [])

    class Follower(SimpleT2Decompiler):
        def op_callsubr(self, index):
            called.add(('own', self.operandStack[-1] + self.localBias))
            super().op_callsubr(index)

        def op_callgsubr(self, index):
            called.add(('shared', self.operandStack[-1] + self.globalBias))
            super().op_callgsubr(index)

    Follower(own, shared, letter.private).execute(letter)
    return called


def type1(font, data):
    program = T1Font.__new__(T1Font)
    program.data, program.encoding = data, 'ascii'
    program.parse()
    values = program.font
    letters, coding = values['CharStrings'], values['Encoding']
    shown = {font.names.get(code) or coding[code] for code in font.codes}
    shown |= {part for name in shown for part in parts_of_accented(name)}
    yield from more_than('the font file', letters, shown | {'.notdef'})
    coded = {code for code, name in enumerate(coding) if name != '.notdef'}
    yield from more_than('the codes in the font file', coded, font.codes)
    texts = [agl.toUnicode(coding[code]) for code in sorted(coded - {SPACE})]
    if not is_sorted(texts):
        yield f'the order of the font file says {"".join(texts)!r}'
    pieces = values['Private'].get('Subrs', [])
    called = set(range(USUAL_PIECES))
    waiting = [*letters.values()]
    while waiting:
        for number in calls_of(waiting.pop()):
            if number not in called and number < len(pieces):
                called.add(number)
                waiting.append(pieces[number])
    yield from more_than('the list of subroutines', range(len(pieces)), called)


def calls_of(piece):
    """
    The numbers in front of every call. A piece can also call another one to change the hints, with that number in
    front: "17 4 callsubr" uses the pieces 17 and 4.
    """
    piece.decompile()
    program = piece.program
    for at, word in enumerate(program):
        if word != 'callsubr':
            continue
        before = [value for value in program[max(0, at - 2) : at] if isinstance(value, int)]
        yield from (number for number in before[-2:] if number >= 0)
