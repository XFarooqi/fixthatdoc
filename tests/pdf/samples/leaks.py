"""
Samples for the ways in which something from under a box could stay in a file. Each file has one of them. The secret is
always the same name, and next to it stands something that must stay.
Usage: leaks.py <folder>
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from make import (
    Array,
    Dictionary,
    Name,
    String,
    line,
    make_field,
    make_form,
    make_picture,
    new_page,
    picture_with_lines,
    pikepdf,
    save,
)

FOLDER = Path(sys.argv[1])
NAME = 'Zubair Qamar'
SHOWN = line(72, 700, NAME, 24)
BOX = (66, 690, 330, 730)
STAYS = line(72, 600, 'Terms of the branch')
BLACK_LINE = '0 0 0 RG 2 w 40 660 m 555 660 l S\n'


def one_page(name, content, resources=None, box=BOX, **entries):
    pdf = pikepdf.new()
    new_page(pdf, content + STAYS, resources=resources, **entries)
    save(pdf, FOLDER, name, {'name': [(0, box)]})


def pattern():
    """An area under the box is filled with a pattern that holds the name as text and as a picture."""
    pdf = pikepdf.new()
    photo = picture_with_lines((400, 100), [(20, NAME, 'black')])
    picture = make_picture(pdf, photo.tobytes(), photo.size)
    tile = pdf.make_stream(line(5, 50, NAME).encode() + b'q 200 0 0 40 5 5 cm /Im Do Q')
    tile.PatternType, tile.PaintType, tile.TilingType = 1, 1, 1
    tile.BBox, tile.XStep, tile.YStep = Array([0, 0, 264, 100]), 264, 100
    tile.Resources = Dictionary(
        Font=Dictionary(
            F1=pdf.make_indirect(
                Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica)
            )
        ),
        XObject=Dictionary(Im=picture),
    )
    content = 'q /Pattern cs /P1 scn 70 695 250 30 re f Q\n' + STAYS
    new_page(pdf, content, resources={'Pattern': {'P1': pdf.make_indirect(tile)}})
    save(pdf, FOLDER, 'leak-pattern', {'name': [(0, BOX)]})


def mesh():
    """A drawing made of coloured triangles, a part of it under the box. Its corners cannot be cut."""
    pdf = pikepdf.new()
    corners = [(100, 640), (300, 640), (200, 720)]
    data = b''.join(
        bytes([0, *(x * 255 // 600).to_bytes(1), *(y * 255 // 850).to_bytes(1), 200, 30, 30])
        for x, y in corners
    )
    shading = pdf.make_stream(data)
    shading.ShadingType, shading.ColorSpace = 4, Name.DeviceRGB
    shading.BitsPerCoordinate, shading.BitsPerComponent, shading.BitsPerFlag = 8, 8, 8
    shading.Decode = Array([0, 600, 0, 850, 0, 1, 0, 1, 0, 1])
    new_page(pdf, '/Sh1 sh\n' + STAYS, resources={'Shading': {'Sh1': pdf.make_indirect(shading)}})
    save(pdf, FOLDER, 'leak-mesh', {'name': [(0, BOX)]})


def drawing():
    """A signature made of curves goes through the box and out of it. A line goes through from side to side."""
    waves = ' '.join(
        f'{90 + 30 * i} {740 if i % 2 else 680} {100 + 30 * i} {740 if i % 2 else 680} {110 + 30 * i} 710 c'
        for i in range(9)
    )
    one_page('leak-drawing', f'1 w 60 710 m {waves} S\n40 705 m 555 705 l S\n')


def listed_by_the_tree():
    """The page has no list of what it draws with. The page tree has it, with a font that only the name uses."""
    pdf = pikepdf.new()
    font = Dictionary(
        Type=Name.Font,
        Subtype=Name.Type1,
        BaseFont=Name('/ABCDEF+QamarSans'),
        FirstChar=0,
        LastChar=255,
        Widths=Array([500] * 256),
    )
    hidden = SHOWN.replace('/F1', '/F2')
    page = new_page(pdf, hidden + STAYS, resources={'Font': {'F2': pdf.make_indirect(font)}})
    pdf.Root.Pages.Resources = pdf.make_indirect(page.Resources)
    del page.Resources
    save(pdf, FOLDER, 'leak-tree', {'name': [(0, BOX)]})


def three_boxes():
    """Three boxes hide the name together. Each alone covers only a third of every letter."""
    pdf = pikepdf.new()
    new_page(pdf, line(72, 700, NAME, 40) + STAYS)
    strips = [(685, 709), (709, 719), (719, 740)]
    boxes = [(0, (66, bottom, 330, top)) for bottom, top in strips]
    save(pdf, FOLDER, 'leak-three-boxes', {'name': boxes})


def marks():
    """Marks around the text, and what a program noted between the instructions, say the name once more."""
    pdf = pikepdf.new()
    listed = pdf.make_indirect(Dictionary(ActualText=String(NAME), MCID=1))
    content = (
        f'% Letter to {NAME}\n'
        f'/Span <</ActualText ({NAME}) /Notes [<</By ({NAME})>>]>> BDC\n{SHOWN}EMC\n'
        f'/P /Listed BDC\n{line(72, 640, "Listed in the resources")}EMC\n'
        f'/{NAME.replace(" ", "")} BMC\n{BLACK_LINE}EMC\n'
        f'/Note <</Text ({NAME})>> DP\n({NAME}) own_word\n'
    )
    resources = {'Properties': {'Listed': listed}}
    new_page(pdf, content + STAYS, resources=resources)
    save(pdf, FOLDER, 'leak-marks', {'name': [(0, BOX)]})


def broken_instructions():
    """The name stands where only some programs look: in operands that are too many, and behind errors."""
    content = (
        f'({NAME}) 0.5 0 0 0.5 w\n({NAME}) ({NAME}) 1 J\n'
        f'BT /F1 24 Tf 72 700 Td ({NAME}) ({NAME}) Tj [({NAME}) 5\n0 0 m ] TJ ET\n'
        f'1 2 << /A ({NAME}) >> gs\n{BLACK_LINE}'
    )
    one_page('leak-broken', content, box=(66, 690, 560, 730))


def unbalanced():
    """The page closes more groups than it has opened, and another one leaves them open, larger and moved."""
    pdf = pikepdf.new()
    new_page(pdf, 'Q Q\n' + SHOWN + STAYS + BLACK_LINE)
    new_page(pdf, 'q q 1.5 0 0 1.5 -36 -350 cm\n' + SHOWN + STAYS + BLACK_LINE)
    second = (-36 + 1.5 * BOX[0], -350 + 1.5 * BOX[1], -36 + 1.5 * BOX[2], -350 + 1.5 * BOX[3])
    save(pdf, FOLDER, 'leak-unbalanced', {'name': [(0, BOX), (1, second)]})


def radio_buttons():
    """The chosen one of three buttons is under the box. The value of the group tells which one it was."""
    pdf = pikepdf.new()
    page = new_page(pdf, STAYS)
    group = pdf.make_indirect(
        Dictionary(
            FT=Name.Btn,
            Ff=1 << 15,
            T=String('Customer'),
            V=Name.ZubairQamar,
            DV=Name.ZubairQamar,
            Kids=Array(),
        )
    )
    for i, value in enumerate(['ZubairQamar', 'Another', 'Nobody']):
        size = [0, 0, 20, 20]
        on = make_form(pdf, '0 0 0 rg 4 4 12 12 re f', size)
        off = make_form(pdf, '0 0 0 RG 4 4 12 12 re S', size)
        looks = Dictionary({'/' + value: on, '/Off': off})
        state = Name('/' + value) if i == 0 else Name.Off
        place = [72 + 100 * i, 700, 92 + 100 * i, 720]
        group.Kids.append(make_field(pdf, page, place, looks, Parent=group, AS=state))
    pdf.Root.AcroForm = Dictionary(Fields=Array([group]))
    save(pdf, FOLDER, 'leak-radio', {'name': [(0, (66, 690, 98, 730))]})


def signature():
    """A digital signature beside the box. Its certificate names the person."""
    pdf = pikepdf.new()
    page = new_page(pdf, SHOWN + STAYS)
    look = make_form(pdf, '0 0 1 RG 1 1 148 38 re S ' + line(10, 15, 'Signed'), [0, 0, 150, 40])
    value = pdf.make_indirect(
        Dictionary(
            Type=Name.Sig,
            Filter=Name('/Adobe.PPKLite'),
            SubFilter=Name('/adbe.pkcs7.detached'),
            Contents=String(b'\x30\x82' + NAME.encode() + bytes(40)),
            ByteRange=Array([0, 10, 20, 10]),
            Name=String(NAME),
        )
    )
    field = make_field(
        pdf, page, [350, 500, 500, 540], look, FT=Name.Sig, T=String('Signature'), V=value
    )
    pdf.Root.AcroForm = Dictionary(Fields=Array([field]), SigFlags=3)
    pdf.Root.Perms = Dictionary(DocMDP=value)
    pdf.Root.DSS = Dictionary(Certs=Array([pdf.make_stream(NAME.encode())]))
    save(pdf, FOLDER, 'leak-signature', {'name': [(0, BOX)]})


def elsewhere():
    """One word of the name is also in a bookmark, on another page and in the name of the file."""
    pdf = pikepdf.new()
    new_page(pdf, SHOWN + STAYS)
    new_page(pdf, line(72, 700, 'Received by Qamar') + STAYS)
    new_page(pdf, STAYS)
    new_page(pdf, STAYS)
    with pdf.open_outline() as outline:
        outline.root.append(pikepdf.OutlineItem('Account of Qamar', 0))
    pdf.docinfo['/Author'] = 'Somebody else'
    metadata = pdf.make_stream(b'<x:xmpmeta xmlns:x="adobe:ns:meta/">Somebody else</x:xmpmeta>')
    metadata.Type, metadata.Subtype = Name.Metadata, Name.XML
    pdf.Root.Metadata = metadata
    save(pdf, FOLDER, 'letter-to-qamar', {'name': [(0, BOX)]})


def lost_page():
    """Some program took the second page out of the document, but a bookmark, a link and a field still lead to it."""
    pdf = pikepdf.new()
    first = new_page(pdf, line(72, 700, 'First page') + STAYS)
    lost = new_page(pdf, SHOWN)
    for number in ('Second', 'Third'):
        new_page(pdf, line(72, 700, f'{number} page') + STAYS)
    view = Array([lost, Name.Fit])
    link = Dictionary(
        Type=Name.Annot,
        Subtype=Name.Link,
        Rect=Array([72, 595, 200, 615]),
        Border=Array([0, 0, 0]),
        Dest=view,
    )
    first.Annots = Array([pdf.make_indirect(link)])
    pdf.Root.OpenAction = view
    with pdf.open_outline() as outline:
        outline.root.append(pikepdf.OutlineItem('First', 0))
        outline.root.append(pikepdf.OutlineItem('Second', 1))
    del pdf.pages[1]
    save(pdf, FOLDER, 'leak-lost-page', {'terms': [(0, (66, 594, 330, 618))]})


def cropped():
    """Only the upper half of the page is shown. The name is in the box, and once more in each kind of thing below."""
    pdf = pikepdf.new()
    photo = picture_with_lines((400, 400), [(20, 'Shown', 'black'), (330, NAME, 'black')])
    picture = make_picture(pdf, photo.tobytes(), photo.size)
    content = (
        f'{SHOWN}{line(72, 350, NAME)}{line(300, 396, "Crosses the border", 14)}'
        f'q 1 0 0 1 0 -350 cm {SHOWN}Q\n1 0 0 RG 72 300 m 200 320 300 280 400 310 c S\n'
        'q 200 0 0 200 350 330 cm /Im Do Q\n'
    )
    new_page(
        pdf,
        content + STAYS,
        resources={'XObject': {'Im': picture}},
        CropBox=Array([0, 400, 595, 842]),
    )
    save(pdf, FOLDER, 'leak-cropped', {'name': [(0, BOX)]})


def stamps():
    """Two stamps share one drawing with the name, and so does a signature. No text of the file says it."""
    pdf = pikepdf.new()
    page = new_page(pdf, STAYS)
    look = make_form(pdf, line(5, 10, NAME, 20), [0, 0, 200, 40])
    first = make_field(pdf, page, [70, 690, 270, 730], look, Subtype=Name.Stamp)
    second = make_field(pdf, page, [70, 440, 270, 480], look, Subtype=Name.Stamp)
    for stamp in (first, second):
        stamp.Contents = String('Received')
    seal = pdf.make_indirect(
        Dictionary(Type=Name.Sig, Filter=Name('/Adobe.PPKLite'), ByteRange=Array([0, 1, 2, 1]))
    )
    place = [350, 440, 550, 480]
    field = make_field(pdf, page, place, look, FT=Name.Sig, T=String('Signature'), V=seal)
    pdf.Root.AcroForm = Dictionary(Fields=Array([field]), SigFlags=3)
    save(pdf, FOLDER, 'leak-stamps', {'name': [(0, (66, 686, 274, 734))]})


def gives_up():
    """After the name comes a picture without data. The viewer stops there and draws nothing that follows."""
    one_page('leak-gives-up', SHOWN + 'BI EI\n')


if __name__ == '__main__':
    pattern()
    mesh()
    drawing()
    listed_by_the_tree()
    three_boxes()
    marks()
    broken_instructions()
    unbalanced()
    radio_buttons()
    signature()
    elsewhere()
    lost_page()
    cropped()
    stamps()
    gives_up()
