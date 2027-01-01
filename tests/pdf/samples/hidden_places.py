"""
Samples for "Redact PDF" with the same name on the page and in places that are easy to overlook. Every place writes
it in another way that PDF allows, and has a neighbour that must stay.
Usage: hidden_places.py <folder>
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from make import (
    Array,
    Dictionary,
    Name,
    String,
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

XMP = """<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Letter</rdf:li></rdf:Alt></dc:title>
<dc:creator><rdf:Seq><rdf:li>Front office of Zubair Qamar</rdf:li></rdf:Seq></dc:creator>
</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>"""


def names_and_structure():
    """Bookmarks, named places, scripts, layers, spoken text, properties and attachments."""
    pdf = pikepdf.new()
    marked = f'/P <</MCID 0>> BDC {line(72, 700, f"Customer {NAME}", 14)} EMC\n'
    first = new_page(pdf, marked + line(72, 600, 'Terms of the branch', 14), StructParents=0)
    second = new_page(pdf, line(72, 700, 'Nothing special here', 14))

    chapter = Array([first, Name.Fit])
    places = Dictionary(Names=Array([String('Intro'), chapter, String(f'of {NAME}'), chapter]))
    action = Dictionary(S=Name.JavaScript, JS=pdf.make_stream(f'var a = "{NAME}";'.encode()))
    scripts = Dictionary(Names=Array([String('start'), action]))
    pdf.Root.Names = Dictionary(Dests=places, JavaScript=scripts)

    root = pdf.make_indirect(Dictionary(Type=Name.StructTreeRoot))
    spoken = Dictionary(
        Type=Name.StructElem,
        S=Name.P,
        P=root,
        Pg=first,
        K=0,
        Alt=String(f'Letter to {NAME}'),
        T=String(b'\xfe\xff' + NAME.encode('utf-16-be')),
        ActualText=String(b'\xef\xbb\xbfCustomer ' + NAME.encode()),
    )
    spoken = pdf.make_indirect(spoken)
    root.K = Array([spoken])
    root.ParentTree = pdf.make_indirect(Dictionary(Nums=Array([0, Array([spoken])])))
    pdf.Root.StructTreeRoot = root

    layers = [
        pdf.make_indirect(Dictionary(Type=Name.OCG, Name=String(title)))
        for title in ('Drawings', f'Notes on {NAME}')
    ]
    pdf.Root.OCProperties = Dictionary(OCGs=Array(layers), D=Dictionary(Order=Array(layers)))

    metadata = pdf.make_stream(XMP.encode())
    metadata.Type, metadata.Subtype = Name.Metadata, Name.XML
    pdf.Root.Metadata = metadata
    pdf.docinfo['/Subject'] = f'About {NAME}'
    pdf.docinfo['/Keywords'] = 'letter, branch'
    pdf.docinfo['/Company'] = NAME.upper()
    second.PieceInfo = Dictionary(Editor=Dictionary(Private=Dictionary(Draft=String(NAME))))
    coded = '<note><b>Zubair</b>&#x20;<b>&#81;amar</b></note>'
    second.Remarks = pdf.make_stream(coded.encode())
    pdf.attachments['draft.txt'] = f'Dear {NAME}'.encode()
    with pdf.open_outline() as outline:
        outline.root.append(pikepdf.OutlineItem('Start', 0))
        outline.root.append(pikepdf.OutlineItem(f'Letter to {NAME}', 0))
        outline.root[1].children.append(pikepdf.OutlineItem('Signature', 1))
    save(pdf, FOLDER, 'hidden', {'customer': [(0, (70, 696, 250, 714))]})


def layers():
    """The name on a layer that is not shown, on one that is, and below them on the page."""
    pdf = pikepdf.new()
    titles = ('Shown', 'Switched off')
    shown, off = (
        pdf.make_indirect(Dictionary(Type=Name.OCG, Name=String(title))) for title in titles
    )
    content = (
        line(72, 700, 'Layers of a drawing', 14)
        + f'/OC /Shown BDC {line(72, 650, "Room of " + NAME, 14)} EMC\n'
        + f'/OC /Off BDC {line(72, 600, "Salary of " + NAME, 14)} EMC\n'
    )
    page = new_page(pdf, content, resources={'Properties': {'Shown': shown, 'Off': off}})
    assert page.Resources.Properties.Off.Name == 'Switched off'
    settings = Dictionary(ON=Array([shown]), OFF=Array([off]), Order=Array([shown, off]))
    pdf.Root.OCProperties = Dictionary(OCGs=Array([shown, off]), D=settings)
    save(pdf, FOLDER, 'layers')


def parts_of_a_page():
    """The instructions of a page can be a list of parts, cut anywhere between two of them. Two pages share a part."""
    pdf = pikepdf.new()
    shared = pdf.make_stream(line(72, 760, 'Every page starts like this', 12).encode())
    for number in range(3):
        page = new_page(pdf, '')
        parts = [
            'q BT /F1 14 Tf',
            f'72 700 Td (Customer: {NAME}) Tj',
            f'ET Q {line(72, 640, f"Page {number + 1} keeps this line")}',
        ]
        page.Contents = Array([shared, *(pdf.make_stream(part.encode()) for part in parts)])
    save(pdf, FOLDER, 'parts', {'first': [(0, (130, 695, 230, 715))]})


def nested_text():
    """Text in forms inside forms, text above a scan that nobody sees, and text written in other ways."""
    pdf = pikepdf.new()
    inner = make_form(pdf, line(0, 0, f'Inner note on {NAME}'), (0, -5, 300, 20))
    outer = make_form(pdf, 'q /In Do Q', (0, -5, 300, 20), {'XObject': {'In': inner}})
    new_page(
        pdf,
        f'q 1 0 0 1 72 700 cm /Out Do Q\n{line(72, 600, "form in a form")}',
        resources={'XObject': {'Out': outer}},
    )
    unseen = f'BT 3 Tr /F1 12 Tf 72 700 Td (Read by OCR: {NAME}) Tj ET\n'
    new_page(pdf, f'0.9 g 60 690 300 40 re f 0 g\n{unseen}{line(72, 600, "text of a scan")}')
    letters = ''.join(f'{ord(letter):02x}' for letter in f'Hex {NAME}')
    new_page(
        pdf, f'BT /F1 12 Tf 5 Tw 72 700 Td <{letters}> Tj ET\n{line(72, 600, "hex and spaces")}'
    )
    kerned = ' '.join(f'({letter}) -30' for letter in NAME)
    new_page(pdf, f'BT /F1 12 Tf 72 700 Td [{kerned}] TJ ET\n{line(72, 600, "single letters")}')
    apart = ''.join(
        f'1 0 0 1 {72 + 9 * place} 700 Tm ({letter}) Tj ' for place, letter in enumerate(NAME)
    )
    new_page(pdf, f'BT /F1 12 Tf {apart}ET\n{line(72, 600, "each letter placed")}')
    cells = ''.join(
        f'{72 + 22 * place} 694 22 20 re S {line(78 + 22 * place, 700, letter)}'
        for place, letter in enumerate(NAME.upper())
    )
    new_page(pdf, cells + line(72, 600, 'the boxes of a form'))
    save(pdf, FOLDER, 'nested')


def shapes():
    """A letter that is a drawing, and frames and rules that must not be taken for one."""
    pdf = pikepdf.new()
    letter = '1 0 0 rg 101 610 m 121 690 l 141 610 l 131 610 l 121 660 l 111 610 l h f 0 g\n'
    new_page(pdf, letter + line(72, 500, 'A letter that is a drawing', 11))
    table = ''.join(f'60 {y} m 400 {y} l S\n' for y in range(560, 700, 20))
    frame = '60 560 340 120 re S 200 560 m 200 680 l S\n'
    content = table + frame + line(70, 625, f'Row of {NAME}') + line(70, 585, 'Row that stays')
    new_page(pdf, content)
    boxes = {'letter': [(0, (100, 605, 142, 695))], 'row': [(1, (66, 621, 198, 636))]}
    save(pdf, FOLDER, 'shapes', boxes)


def read_scans():
    """Scans whose recognised text stands a little above the words in the picture, and a page with normal text."""
    pdf = pikepdf.new()
    words, size = 'Account 9988776655', (1190, 1684)
    image = picture_with_lines(size, [(260, words, 'black')])
    picture = make_picture(pdf, jpeg(image), size, filter=Name.DCTDecode)
    resources = {'XObject': {'Im': picture}}
    scan = 'q 595 0 0 842 0 0 cm /Im Do Q\n'
    new_page(pdf, f'{scan}3 Tr {line(20, 722, words)}', resources=resources)
    new_page(pdf, line(20, 722, words) + scan, resources=resources)
    new_page(pdf, line(20, 700, words) + line(20, 600, 'This line stays'))
    save(pdf, FOLDER, 'read-scans', {'line': [(page, (16, 690, 300, 716)) for page in range(3)]})


for make in (names_and_structure, layers, parts_of_a_page, nested_text, shapes, read_scans):
    make()
