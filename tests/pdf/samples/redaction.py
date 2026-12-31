"""
Samples for "Redact PDF". What has to go is always one of the invented names and numbers in SECRETS below.
Usage: redaction.py <folder>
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
    jpeg,
    line,
    make_form,
    make_picture,
    new_page,
    picture_with_lines,
    pikepdf,
    save,
)

FOLDER = Path(sys.argv[1])
NAME = 'Zubair Qamar'
CARD = '42101-1234567-1'
ACCOUNT = '9988776655'


def turned_pages():
    """The same page in every way it can be turned, moved and cropped. The name is also in the bookmarks and so on."""
    layouts = [
        {'box': (0, 0, 595, 842)},
        {'box': (0, 0, 595, 842), 'Rotate': 90},
        {'box': (-40, 30, 555, 872), 'Rotate': 180},
        {'box': (100, 100, 695, 942), 'Rotate': 270},
        {'box': (0, 0, 595, 842), 'CropBox': Array([60, 80, 520, 760])},
        {'box': (-20, -30, 575, 812), 'CropBox': Array([0, 40, 540, 700]), 'Rotate': 90},
        {'box': (0, 0, 595, 842), 'UserUnit': 2},
    ]
    pdf = pikepdf.new()
    photo = picture_with_lines((400, 120), [(40, f'{NAME} 4417', 'black')])
    texts, pictures = [], []
    for number, layout in enumerate(layouts):
        left, bottom = layout['box'][:2]
        content = (
            line(left + 150, bottom + 540, f'Name: {NAME} 4417 end', 14)
            + line(left + 150, bottom + 500, f'Keep this line {number + 1}', 14)
            + f'q 200 0 0 60 {left + 150} {bottom + 382} cm /Im Do Q\n'
        )
        picture = make_picture(pdf, jpeg(photo), photo.size, filter=Name.DCTDecode)
        new_page(pdf, content, resources={'XObject': {'Im': picture}}, **layout)
        texts.append((number, (left + 146, bottom + 535, left + 350, bottom + 555)))
        pictures.append((number, (left + 149, bottom + 381, left + 351, bottom + 443)))
    pdf.pages[0].obj.Thumb = make_picture(pdf, b'\xff' * 300, (10, 10))
    pdf.docinfo['/Title'] = f'Case {NAME} 4417'
    pdf.docinfo['/Author'] = 'Clerk'
    pdf.attachments['list.txt'] = b'inside'
    with pdf.open_outline() as outline:
        outline.root.append(pikepdf.OutlineItem(f'File of {NAME} 4417', 0))
        outline.root.append(pikepdf.OutlineItem('Other', 1))
    save(pdf, FOLDER, 'turned', {'all': texts + pictures, 'first': texts[:1]})


def tight_lines():
    """Lines so close that a box over one of them also touches its neighbours."""
    pdf = pikepdf.new()
    font_size, distance = 11, 11
    lines = [
        'Discount Speed limits apply to every quiet jogging party',
        f'Customer {NAME} pays by account {ACCOUNT}',
        'Black pages beyond this point have to stay readable',
    ]
    content = ''.join(
        line(60, 700 - i * distance, words, font_size) for i, words in enumerate(lines)
    )
    new_page(pdf, content)
    middle = 700 - distance
    save(pdf, FOLDER, 'tight-lines', {'middle': [(0, (58, middle - 5, 400, middle + 11.5))]})


def spoken_text():
    """Text with a second version for programs that read aloud (ActualText), as Chrome and LibreOffice write it."""
    pdf = pikepdf.new()
    words = f'(Account {ACCOUNT} of ) Tj (Sana Malik) Tj'
    show = f'BT /F1 14 Tf 72 700 Td {words} ET EMC\n'
    spoken = f'Account {ACCOUNT} of Sana Malik'
    new_page(pdf, f'/Span <</ActualText ({spoken})>> BDC {show}' + line(72, 600, 'plain line', 14))
    page = new_page(pdf, f'/Span /M0 BDC {show}' + line(72, 600, 'second line', 14))
    page.Resources.Properties = Dictionary(M0=Dictionary(ActualText=String(spoken)))
    # Where the number stands. A digit of Helvetica is 0.556 wide, and "Account " is 3.891.
    left = 72 + 3.891 * 14
    box = (left, 700, left + len(ACCOUNT) * 0.556 * 14, 709.5)
    save(pdf, FOLDER, 'spoken', {'number': [(0, box), (1, box)]})


def comments():
    """A highlight with its window, a reply to it and a link, all of them also in the structure of the page."""
    pdf = pikepdf.new()
    content = line(72, 700, 'Salary of Mr Bilal is in this line', 14)
    page = new_page(pdf, content + line(72, 600, 'nothing here', 14))

    def note(kind, box, **entries):
        entry = Dictionary(Type=Name.Annot, Subtype=Name('/' + kind), Rect=Array(box), P=page)
        for key, value in entries.items():
            entry['/' + key] = value
        return pdf.make_indirect(entry)

    highlight = note(
        'Highlight',
        (72, 695, 300, 715),
        QuadPoints=Array([72, 715, 300, 715, 72, 695, 300, 695]),
        C=Array([1, 1, 0]),
        Contents=String('COMMENTSECRET 450000 rupees'),
        T=String('Boss Rehman'),
        F=4,
    )
    window = note('Popup', (400, 500, 560, 560), Parent=highlight)
    highlight.Popup = window
    reply = note('Text', (400, 300, 420, 320), Contents=String('REPLYSECRET ok'), IRT=highlight)
    address = Dictionary(S=Name.URI, URI=String('mailto:linksecret@bank.example'))
    link = note('Link', (72, 690, 300, 720), A=address, Border=Array([0, 0, 0]), StructParent=1)
    page.Annots = Array([link, highlight, window, reply])
    root = pdf.make_indirect(Dictionary(Type=Name.StructTreeRoot))
    place = Dictionary(Type=Name.OBJR, Obj=link, Pg=page)
    element = Dictionary(Type=Name.StructElem, S=Name.Link, P=root, Pg=page, K=place)
    element = pdf.make_indirect(element)
    root.K = Array([element])
    root.ParentTree = pdf.make_indirect(Dictionary(Nums=Array([1, element])))
    pdf.Root.StructTreeRoot = root
    save(pdf, FOLDER, 'comments', {'line': [(0, (70, 694, 310, 716))]})


def fields():
    """A form on two pages. The number is one field with a box on each page."""
    pdf = pikepdf.new()
    font = helvetica(pdf)
    first = new_page(pdf, line(72, 760, 'Form page one: Ahmed Raza Khan', 14))
    second = new_page(pdf, line(72, 760, 'Form page two', 14))

    def look(words):
        content = '/Tx BMC ' + line(2, 5, words) + ' EMC'
        return Dictionary(N=make_form(pdf, content, (0, 0, 228, 20)))

    def place(page, kind, bottom, words, **entries):
        entry = Dictionary(Type=Name.Annot, Subtype=Name('/' + kind), P=page, F=4, AP=look(words))
        entry.Rect = Array([72, bottom, 300, bottom + 20])
        for key, value in entries.items():
            entry['/' + key] = value
        entry = pdf.make_indirect(entry)
        page.Annots = Array([*page.get('/Annots', []), entry])
        return entry

    def field(title, value, *places):
        entry = Dictionary(
            FT=Name.Tx, T=String(title), V=String(value), DA=String('/Helv 12 Tf 0 g')
        )
        entry = pdf.make_indirect(entry)
        entry.Kids = Array([place(page, 'Widget', y, value, Parent=entry) for page, y in places])
        return entry

    list_of_fields = [
        field('name', 'Ahmed Raza Khan', (first, 700)),
        field('number', CARD, (first, 650), (second, 650)),
    ]
    note = 'Note about Ahmed Raza Khan'
    place(first, 'FreeText', 500, note, Contents=String(note), DA=String('/Helv 12 Tf 0 g'))
    pdf.Root.AcroForm = Dictionary(
        Fields=Array(list_of_fields),
        DR=Dictionary(Font=Dictionary(Helv=font)),
        DA=String('/Helv 12 Tf 0 g'),
    )
    boxes = {
        'printed name': [(0, (160, 755, 300, 775))],
        'first number': [(0, (70, 648, 302, 672))],
    }
    save(pdf, FOLDER, 'fields', boxes)


def shared_parts():
    """One picture and one letterhead that all pages use."""
    pdf = pikepdf.new()
    image = picture_with_lines((800, 200), [(40, NAME, 'black'), (120, 'Branch office', 'navy')])
    picture = make_picture(pdf, jpeg(image), image.size, filter=Name.DCTDecode)
    letterhead = make_form(
        pdf, line(72, 760, 'Letterhead, telephone 0300-1234567', 14), (0, 0, 595, 842)
    )
    for number in range(3):
        content = '/Head Do q 400 0 0 100 72 500 cm /Im Do Q\n' + line(
            72, 400, f'Letter {number + 1}'
        )
        new_page(pdf, content, resources={'XObject': {'Head': letterhead, 'Im': picture}})
    boxes = {
        'second picture': [(1, (72, 555, 400, 595))],
        'second telephone': [(1, (228, 755, 320, 775))],
    }
    save(pdf, FOLDER, 'shared', boxes)


def older_version():
    """The name was replaced by a program that only adds to the end of a file, so the first version is still inside."""
    pdf = pikepdf.new()
    new_page(pdf, line(72, 700, f'First version for {NAME}', 14))
    path = FOLDER / 'older.pdf'
    save(pdf, FOLDER, 'older', static_id=False, object_stream_mode=pikepdf.ObjectStreamMode.disable)
    data = path.read_bytes()
    with pikepdf.open(path) as saved:
        number = saved.pages[0].obj.Contents.objgen[0]
        root, size = saved.Root.objgen[0], len(saved.objects) + 1
    content = line(72, 700, 'Second version for nobody', 14).encode()
    added = b'\n%d 0 obj\n<< /Length %d >>\nstream\n%s\nendstream\nendobj\n' % (
        number,
        len(content),
        content,
    )
    table = len(data) + len(added)
    start = int(data.rsplit(b'startxref', 1)[1].split()[0])
    added += b'xref\n%d 1\n%010d 00000 n \n' % (number, len(data) + 1)
    added += b'trailer\n<< /Size %d /Root %d 0 R /Prev %d >>\n' % (size, root, start)
    path.write_bytes(data + added + b'startxref\n%d\n%%%%EOF\n' % table)


def unusual_fonts():
    """Fonts that need care: one written from top to bottom, one that does not say which letters it shows."""
    pdf = pikepdf.new()
    new_page(pdf, line(72, 700, f'Normal text about {NAME}', 14) + line(72, 600, 'stays text', 14))
    vertical = Dictionary(
        Type=Name.Font,
        Subtype=Name.Type0,
        BaseFont=Name('/Sample-Vertical'),
        Encoding=Name('/Identity-V'),
        ToUnicode=pdf.make_stream(letters_of_codes(' ABCDEFGHIJKLMNOPQRSTUVWXYZ')),
        DescendantFonts=Array([
            Dictionary(
                Type=Name.Font,
                Subtype=Name.CIDFontType2,
                BaseFont=Name('/Sample-Vertical'),
                CIDSystemInfo=Dictionary(Registry=String('Adobe'), Ordering=String('Identity'), Supplement=0),
                FontDescriptor=Dictionary(
                    Type=Name.FontDescriptor,
                    FontName=Name('/Sample-Vertical'),
                    Flags=4,
                    FontBBox=Array([0, -200, 1000, 900]),
                    ItalicAngle=0,
                    Ascent=900,
                    Descent=-200,
                    CapHeight=700,
                    StemV=80,
                ),
            )
        ]),
    )  # fmt: skip
    codes = ''.join(f'{" ABCDEFGHIJKLMNOPQRSTUVWXYZ".index(letter):04X}' for letter in 'ZUBAIR')
    content = f'BT /F2 20 Tf 300 700 Td <{codes}> Tj ET\n' + line(72, 700, NAME, 14)
    new_page(pdf, content, resources={'Font': {'F2': pdf.make_indirect(vertical)}})
    box = [0, 0, 700, 700]
    shape = pdf.make_stream(b'700 0 0 0 700 700 d1 0 0 600 700 re f')
    signs = [Name('/sign1'), Name('/sign2'), Name('/sign3')]
    silent = Dictionary(
        Type=Name.Font,
        Subtype=Name.Type3,
        FontBBox=Array(box),
        FontMatrix=Array([0.001, 0, 0, 0.001, 0, 0]),
        FirstChar=1,
        LastChar=3,
        Widths=Array([700, 700, 700]),
        Encoding=Dictionary(Type=Name.Encoding, Differences=Array([1, *signs])),
        CharProcs=Dictionary(sign1=shape, sign2=shape, sign3=shape),
    )
    content = 'BT /F2 20 Tf 72 700 Td <010203010203> Tj ET\n' + line(72, 600, NAME, 14)
    new_page(pdf, content, resources={'Font': {'F2': pdf.make_indirect(silent)}})
    image = picture_with_lines((400, 120), [(40, NAME, 'black')])
    picture = make_picture(pdf, jpeg(image), image.size, filter=Name.DCTDecode)
    new_page(pdf, 'q 400 0 0 120 72 600 cm /Im Do Q', resources={'XObject': {'Im': picture}})
    save(pdf, FOLDER, 'fonts', {'vertical': [(1, (288, 560, 312, 712))]})


def frequent_name():
    """A letter to somebody whose name is on all other pages as well."""
    pdf = pikepdf.new()
    new_page(pdf, line(72, 700, 'Please pay the sum to Qamar before May', 14))
    for number in range(2, 6):
        new_page(pdf, line(72, 700, f'Report {number} about Qamar', 14))
    save(pdf, FOLDER, 'frequent', {'first line': [(0, (68, 690, 400, 716))]})


def tree_in_a_circle():
    """
    The list of all pages says that it belongs to one of these pages, so a search upwards never ends. MuPDF does not draw
    such a file, so there is one without that fault to compare with.
    """
    pdf = pikepdf.new()
    for number, words in enumerate((NAME, 'second', 'third', 'fourth'), 1):
        new_page(pdf, line(72, 700, words, 24) + line(72, 560, f'Last line of page {number}'))
    save(pdf, FOLDER, 'no-circle')
    pdf.Root.Pages.Parent = pdf.pages[0].obj
    save(pdf, FOLDER, 'circle', {'name': [(0, (68, 690, 300, 724))]})


def letters_of_codes(letters):
    """The table that tells which letter a two-byte code shows."""
    lines = ''.join(f'<{code:04X}> <{ord(letter):04X}>\n' for code, letter in enumerate(letters))
    return (
        '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapType 2 def\n'
        '1 begincodespacerange <0000> <FFFF> endcodespacerange\n'
        f'{len(letters)} beginbfchar\n{lines}endbfchar endcmap end end'
    ).encode()


for make in (
    turned_pages,
    tight_lines,
    spoken_text,
    comments,
    fields,
    shared_parts,
    older_version,
    unusual_fonts,
    frequent_name,
    tree_in_a_circle,
):
    make()
