"""
Forms with every kind of field. Everything in them is invented. The PDF tools and the editors both use them.
Usage: forms.py <folder>

form.pdf          three pages. Page 2 is turned, page 3 is cropped
filled.pdf        the same with a few answers, to change them
needs-looks.pdf   the same, but one field has an old look and the reader is asked to draw all values itself
both-forms.pdf    the same with a second form for Adobe Reader (XFA), and only-xfa.pdf without any other form
plain.pdf         no form at all
old-looks.pdf     values that differ from the stored looks, or have none. old-looks-urdu.pdf also has one in Urdu
groups.pdf        two fields that belong to a group
on-top.pdf        fields and comments whose stored looks all programs draw alike, also on a turned page
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from make import (
    A4,
    Array,
    Dictionary,
    Name,
    String,
    line,
    make_form,
    new_page,
    pikepdf,
    save,
)

FOLDER = Path(sys.argv[1])
SMALL = String('/Helv 11 Tf 0 g')
FITTING = String('/Helv 0 Tf 0 g')  # the program chooses the size

# What a field may or must do, as PDF counts it
REQUIRED, MULTILINE, READ_ONLY = 1 << 1, 1 << 12, 1
RADIO, COMBO, EDITABLE, SEVERAL = 0b11 << 14, 1 << 17, 1 << 18, 1 << 21
CELLS, SECRET = 1 << 24, 1 << 13


def type1(pdf, name):
    entries = {'Type': Name.Font, 'Subtype': Name.Type1, 'Encoding': Name.WinAnsiEncoding}
    return pdf.make_indirect(Dictionary(BaseFont=Name('/' + name), **entries))


def frame(**entries):
    return Dictionary(BC=Array([0.3, 0.3, 0.3]), **entries)


def choices(*names):
    return Array([String(name) for name in names])


class Form:
    """A file with fields. Places are [left, bottom, right, top] in points from the lower left corner."""

    def __init__(self, *pages):
        self.pdf = pikepdf.new()
        fonts = {'Helv': 'Helvetica', 'TiBo': 'Times-Bold', 'Cour': 'Courier'}
        self.fonts = Dictionary({'/' + key: type1(self.pdf, name) for key, name in fonts.items()})
        self.pages = [new_page(self.pdf, '', A4, **entries) for entries in pages]
        self.fields = []

    def say(self, page, x, y, words, size=11):
        stream = self.pdf.make_stream(line(x, y, words, size).encode('latin1'))
        self.pdf.pages[page].contents_add(stream)

    def look(self, width, height, content):
        look = make_form(self.pdf, content, (0, 0, width, height))
        look.Resources = Dictionary(Font=self.fonts)
        return look

    def place(self, page, rect, **entries):
        """The part of a field that a page shows."""
        widget = Dictionary(Type=Name.Annot, Subtype=Name.Widget, Rect=Array(rect), F=4, **entries)
        widget.P = self.pages[page]
        if '/MK' not in widget:
            widget.MK = frame()
        widget = self.pdf.make_indirect(widget)
        self.pages[page].Annots = self.pages[page].get('/Annots', Array())
        self.pages[page].Annots.append(widget)
        return widget

    def add(self, kind, page, name, rect, **entries):
        """A field with one place. old: what its look says, which can differ from the value."""
        old = entries.pop('old', None)
        entries = {'DA': SMALL, **entries} if kind != Name.Sig else entries
        field = self.place(page, rect, FT=kind, T=String(name), **entries)
        if old is not None:
            width, height = rect[2] - rect[0], rect[3] - rect[1]
            words = f'/Tx BMC BT /Helv 11 Tf 0 g 3 6 Td ({old}) Tj ET EMC'
            field.AP = Dictionary(N=self.look(width, height, words))
        self.fields.append(field)
        return field

    def group(self, name, **entries):
        """A field with several places."""
        field = self.pdf.make_indirect(Dictionary(T=String(name), Kids=Array(), **entries))
        self.fields.append(field)
        return field

    def tick_looks(self, on, size):
        edge = f'q 0 G 1 w 1 1 {size - 2} {size - 2} re S Q '
        start, side = f'{size * 0.3:.2f}', f'{size * 0.4:.2f}'
        dot = f'0 0 .8 rg {start} {start} {side} {side} re f'
        looks = {'/' + on: self.look(size, size, edge + dot), '/Off': self.look(size, size, edge)}
        return Dictionary(N=Dictionary(looks))

    def tick(self, page, corner, on, parent=None, sign='4', **entries):
        """A box or button of 16 points. sign: how ZapfDingbats calls its mark, l for a dot."""
        x, y = corner
        entries = {
            'AS': Name.Off,
            **entries,
            'MK': frame(CA=String(sign)),
            'AP': self.tick_looks(on, 16),
        }
        box = self.place(page, [x, y, x + 16, y + 16], **entries)
        if parent is None:
            box.FT = Name.Btn
            self.fields.append(box)
        else:
            box.Parent = parent
            parent.Kids.append(box)
        return box

    def save(self, name, **settings):
        resources = Dictionary(Font=self.fonts)
        self.pdf.Root.AcroForm = Dictionary(
            Fields=Array(self.fields), DA=FITTING, DR=resources, **settings
        )
        save(self.pdf, FOLDER, name)


def every_kind():
    form = Form({}, {'Rotate': 90}, {'CropBox': Array([40, 60, 560, 800])})
    form.say(0, 60, 790, 'Registration form', 18)
    labels = {
        'Full name': 744,
        'Post code': 714,
        'Remarks': 654,
        'Account': 594,
        'Office only': 564,
        'Total': 534,
        'No look yet': 504,
        'Newsletter': 474,
        'Colour': 444,
        'Member': 414,
        'City': 384,
        'Title': 354,
        'Days': 314,
        'Signature': 234,
    }
    for words, y in labels.items():
        form.say(0, 60, y, words)

    def text(page, name, rect, **entries):
        return form.add(Name.Tx, page, name, rect, **entries)

    text(0, 'person.name', [160, 740, 420, 760], TU=String('Your full name'), Ff=REQUIRED)
    text(0, 'postcode', [160, 710, 260, 730], MaxLen=5)
    blue = String('/Helv 0 Tf 0 0 .6 rg')
    text(0, 'remarks', [160, 620, 480, 700], Ff=MULTILINE, DA=blue)
    text(0, 'account', [160, 590, 400, 610], Ff=CELLS, MaxLen=12)
    fixed = {'V': String('LOCKED 77'), 'old': 'LOCKED 77'}
    text(0, 'office', [160, 560, 300, 580], Ff=READ_ONLY, **fixed)
    text(0, 'total', [160, 530, 260, 550], Q=2, DA=FITTING)
    text(0, 'bare', [160, 500, 300, 520], V=String('kept value'))
    form.tick(0, (160, 470), 'Yes', T=String('news'))
    colour = form.group('colour', FT=Name.Btn, Ff=RADIO, V=Name.Off)
    for x, name in ((160, 'red'), (230, 'green'), (300, 'blue')):
        form.tick(0, (x, 440), name, colour, sign='l')
        form.say(0, x + 20, 444, name)
    member = form.group('member', FT=Name.Btn, TU=String('Are you a member?'))
    for x, name in ((160, 'Yes'), (230, 'No')):
        form.tick(0, (x, 410), name, member)
        form.say(0, x + 20, 414, name)
    cities = {'LHE': 'Lahore', 'KHI': 'Karachi', 'UET': 'Quetta'}
    pairs = Array([choices(short, name) for short, name in cities.items()])
    form.add(Name.Ch, 0, 'city', [160, 380, 320, 400], Ff=COMBO, Opt=pairs)
    titles = choices('Mr', 'Ms', 'Dr')
    form.add(Name.Ch, 0, 'title', [160, 350, 320, 370], Ff=COMBO | EDITABLE, Opt=titles)
    days = choices('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat')
    form.add(Name.Ch, 0, 'days', [160, 270, 260, 335], Ff=SEVERAL, Opt=days)
    form.add(Name.Sig, 0, 'sig', [160, 220, 360, 250])
    form.say(1, 60, 744, 'Sideways page')
    text(1, 'side', [160, 740, 420, 760])
    text(1, 'upright', [500, 300, 520, 560], MK=frame(R=90))
    form.say(2, 80, 744, 'Offset page')
    text(2, 'offset', [200, 740, 420, 760])
    twice = form.group('twice', FT=Name.Tx, DA=SMALL)
    for page, rect in ((0, [160, 180, 300, 200]), (2, [200, 700, 340, 720])):
        twice.Kids.append(form.place(page, rect, Parent=twice))
    return form


def field_of(form, name):
    return next(field for field in form.fields if str(field.T) == name)


def variants():
    every_kind().save('form')

    form = every_kind()
    for name, state in (('member', 'No'), ('news', 'Yes'), ('colour', 'green')):
        field = field_of(form, name)
        field.V = Name('/' + state)
        for box in field.get('/Kids', [field]):
            box.AS = Name('/' + state) if '/' + state in box.AP.N else Name.Off
    form.save('filled')

    form = every_kind()
    remarks = field_of(form, 'remarks')
    remarks.V = String('new value')
    remarks.AP = Dictionary(N=form.look(320, 80, 'BT /Helv 11 Tf 3 60 Td (stale look) Tj ET'))
    form.save('needs-looks', NeedAppearances=True)

    form = every_kind()
    other = form.pdf.make_stream(b'<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>')
    form.save('both-forms', XFA=other, CO=Array([field_of(form, 'total')]))


def fields_in_groups():
    form = Form({})
    group = form.group('person')
    for row, name in enumerate(('name', 'town')):
        rect = [160, 740 - 30 * row, 420, 760 - 30 * row]
        field = form.place(0, rect, FT=Name.Tx, T=String(name), DA=SMALL, V=String(f'my {name}'))
        field.Parent = group
        group.Kids.append(field)
    form.save('groups')


def without_fields():
    pdf = pikepdf.new()
    new_page(pdf, line(72, 750, 'Please wait...', 14))
    save(pdf, FOLDER, 'plain')
    other = pdf.make_stream(b'<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>')
    pdf.Root.AcroForm = Dictionary(Fields=Array(), XFA=other)
    save(pdf, FOLDER, 'only-xfa')


def old_looks(has_urdu=False):
    form = Form({})

    def add(kind, name, rect, **entries):
        form.say(0, 40, rect[1] + 6, name, 9)
        form.add(kind, 0, name, rect, **entries)

    def text(name, rect, value, **entries):
        add(Name.Tx, name, rect, V=String(value), **entries)

    red = String('/TiBo 14 Tf .7 0 0 rg')
    text('times', [160, 780, 420, 804], 'Fresh serif words', old='Old words', DA=red)
    text('right', [160, 750, 300, 770], '1,250.00', Q=2, DA=FITTING)
    text('comb', [160, 720, 320, 740], 'AB12 34', old='ZZ', Ff=CELLS, MaxLen=8)
    remark = (
        'A longer remark that has to wrap over several lines inside its box.\nAnd a second one.'
    )
    paper = Dictionary(BC=Array([0]), BG=Array([1, 1, 0.8]))
    blue = String('/Helv 10 Tf 0 0 .6 rg')
    text('long', [160, 620, 360, 710], remark, Ff=MULTILINE, DA=blue, MK=paper)
    cities = Array([choices('LHE', 'Lahore'), choices('KHI', 'Karachi')])
    city = {'V': String('KHI'), 'old': 'Lahore', 'Ff': COMBO, 'Opt': cities}
    add(Name.Ch, 'city', [160, 590, 300, 610], **city)
    days = {'V': String('Tue'), 'Ff': SEVERAL, 'Opt': choices('Mon', 'Tue', 'Wed')}
    add(Name.Ch, 'days', [160, 520, 260, 580], **days)
    text('secret', [160, 490, 300, 510], 'abcd', Ff=SECRET)
    text('same', [160, 460, 300, 480], 'Right already', old='Right already')
    typewriter = String('/Cour 9 Tf 0 g')
    text('signs', [160, 430, 300, 450], 'Müller (Köln) €5', old='x', DA=typewriter)
    text('emptied', [160, 400, 300, 420], '', old='should be gone')
    text('turned', [500, 600, 520, 760], 'Sideways', MK=Dictionary(R=90, BC=Array([0])))
    form.tick(0, (160, 370), 'On', T=String('ticked'), V=Name.On)
    form.tick(0, (160, 340), 'On', T=String('look only'), AS=Name.On)
    if has_urdu:
        text('urdu', [160, 310, 300, 330], 'کراچی')
    form.save('old-looks-urdu' if has_urdu else 'old-looks', NeedAppearances=True)


def on_top():
    form = Form({}, {'Rotate': 90})
    for page in (0, 1):
        form.say(page, 72, 780, 'Fields with looks', 14)
        for y, words in ((670, 'Typed before'), (610, 'Second value')):
            field = form.add(Name.Tx, page, f'{words} {page}', [150, y, 350, y + 22])
            field.V = String(words)
            content = f'0 G 1 w .5 .5 199 21 re S BT /Helv 12 Tf 0 g 4 7 Td ({words}) Tj ET'
            field.AP = Dictionary(N=form.look(200, 22, content))
        form.tick(page, (150, 560), 'Yes', T=String(f'tick {page}'), V=Name.Yes, AS=Name.Yes)
        remark = Dictionary(Type=Name.Annot, Subtype=Name.Square, F=4, C=Array([0.8, 0, 0]))
        remark.Rect = Array([150, 460, 350, 510])
        remark.AP = Dictionary(N=form.look(200, 50, '.8 0 0 RG 3 w 2 2 196 46 re S'))
        form.pages[page].Annots.append(form.pdf.make_indirect(remark))
    form.save('on-top')


variants()
fields_in_groups()
without_fields()
old_looks()
old_looks(has_urdu=True)
on_top()
