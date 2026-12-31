"""
Pages that are allowed but unusual: what they draw last, how they count and what they hide has to survive when a tool
adds something, moves them to other paper or puts them into another file.
Usage: odd_pages.py <folder>
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from make import (
    Array,
    Dictionary,
    Name,
    String,
    helvetica,
    line,
    make_field,
    make_form,
    new_page,
    pikepdf,
    save,
)

FOLDER = Path(sys.argv[1])
FRAME = '0 0.4 0.7 RG 2 w 40 60 515 722 re S\n'


def open_state():
    """Pages that end while they are still turned, scaled or in the middle of a text. The last one is tidy."""
    pdf = pikepdf.new()
    half = '.5 0 0 .5 0 0 cm\n'
    new_page(pdf, FRAME + 'q ' + half + line(200, 1400, 'saved once, never restored', 24))
    new_page(
        pdf, FRAME + 'Q Q ' + half + line(200, 1400, 'restored too often, then half as large', 24)
    )
    new_page(pdf, FRAME + 'q q 1 0 0 1 60 40 cm ' + line(60, 640, 'saved twice', 14) + 'Q\n')
    new_page(
        pdf, FRAME + line(100, 700, 'ends in a text', 14) + 'BT /F1 14 Tf 100 660 Td (open) Tj'
    )
    new_page(pdf, FRAME + line(100, 700, 'a tidy page', 14))
    save(pdf, FOLDER, 'open-state')


def larger_units():
    """A page whose measures count double, one that counts in tenths of an inch, and a normal one."""
    pdf = pikepdf.new()
    new_page(pdf, line(50, 380, 'one unit is two points', 6), box=(0, 0, 297.5, 421), UserUnit=2)
    tenths = (0, 0, 595 / 7.2, 842 / 7.2)
    new_page(pdf, line(14, 105, 'one unit is 7.2 points', 12 / 7.2), box=tenths, UserUnit=7.2)
    new_page(pdf, line(100, 760, 'one unit is one point', 12))
    save(pdf, FOLDER, 'larger-units')


def hidden_layers():
    """Layers that are all off, except those in a list. The third one is in no list at all."""
    pdf = pikepdf.new()
    shown, hidden, unnamed = (
        pdf.make_indirect(Dictionary(Type=Name.OCG, Name=String(title)))
        for title in ('Shown', 'Draft', 'Remarks')
    )
    for number in range(1, 4):
        content = (
            f'/OC /A BDC {line(100, 700, f"Offer, page {number}", 16)} EMC\n'
            f'/OC /B BDC {line(60, 500, "DRAFT PRICES", 60)} EMC\n'
            f'/OC /C BDC {line(100, 400, "remarks for colleagues", 16)} EMC\n'
        )
        layers = {'Properties': {'A': shown, 'B': hidden, 'C': unnamed}}
        new_page(pdf, content, resources=layers)
    pdf.Root.OCProperties = Dictionary(
        OCGs=Array([shown, hidden, unnamed]),
        D=Dictionary(BaseState=Name.OFF, ON=Array([shown]), Order=Array([shown, hidden])),
    )
    save(pdf, FOLDER, 'hidden-layers')


def answers():
    """A filled form: a text, a tick, a choice of two, and a number that stands on both pages."""
    pdf = pikepdf.new()
    font = helvetica(pdf)
    pdf.Root.AcroForm = pdf.make_indirect(
        Dictionary(
            Fields=Array(),
            DA=String('/Helv 12 Tf 0 g'),
            DR=Dictionary(Font=Dictionary(Helv=font)),
        )
    )
    fields = pdf.Root.AcroForm.Fields
    first = new_page(pdf, line(72, 760, 'Request, page one', 14))
    second = new_page(pdf, line(72, 760, 'Request, page two', 14))

    def words(page, rect, text, **entries):
        return make_field(pdf, page, rect, looks=words_in(rect, text), **entries)

    def words_in(rect, text):
        return make_form(pdf, line(3, 6, text), (0, 0, rect[2] - rect[0], rect[3] - rect[1]))

    def mark(page, rect, value, is_on, **entries):
        filled = make_form(pdf, '0 g 3 3 10 10 re f', (0, 0, 16, 16))
        empty = make_form(pdf, '0 G 1 1 14 14 re S', (0, 0, 16, 16))
        looks = Dictionary({value: filled, '/Off': empty})
        state = Name(value if is_on else '/Off')
        return make_field(pdf, page, rect, looks=looks, AS=state, **entries)

    text = {'FT': Name.Tx, 'DA': String('/Helv 12 Tf 0 g')}
    fields.append(
        words(
            first,
            (72, 700, 300, 720),
            'Sana Malik',
            T=String('name'),
            V=String('Sana Malik'),
            **text,
        )
    )
    fields.append(
        mark(
            first,
            (72, 660, 88, 676),
            '/Yes',
            is_on=True,
            FT=Name.Btn,
            T=String('agree'),
            V=Name.Yes,
        )
    )
    choice = pdf.make_indirect(
        Dictionary(FT=Name.Btn, Ff=1 << 15, T=String('kind'), V=Name('/New'), Kids=Array())
    )
    for left, value in ((72, '/New'), (120, '/Old')):
        rect = (left, 620, left + 16, 636)
        choice.Kids.append(mark(first, rect, value, is_on=value == '/New', Parent=choice))
    number = pdf.make_indirect(
        Dictionary(T=String('number'), V=String('77-4410'), Kids=Array(), **text)
    )
    for page in (first, second):
        number.Kids.append(words(page, (72, 580, 300, 600), '77-4410', Parent=number))
    fields.extend([choice, number])
    save(pdf, FOLDER, 'answers')


def deep_bookmarks(depth=30000):
    """Every bookmark stands below the one before."""
    pdf = pikepdf.new()
    pages = [new_page(pdf, line(100, 700, f'chapter {number}')) for number in (1, 2, 3)]
    entries = [
        pdf.make_indirect(
            Dictionary(
                Title=String(f'level {level}'), Dest=Array([pages[level % 3], Name.Fit]), Count=1
            )
        )
        for level in range(depth)
    ]
    root = pdf.make_indirect(Dictionary(Type=Name.Outlines, Count=1))
    for parent, entry in zip([root, *entries], entries, strict=False):
        parent.First = parent.Last = entry
        entry.Parent = parent
    del entries[-1].Count
    pdf.Root.Outlines = root
    save(pdf, FOLDER, 'deep-bookmarks', object_stream_mode=pikepdf.ObjectStreamMode.generate)


open_state()
larger_units()
hidden_layers()
answers()
deep_bookmarks()
