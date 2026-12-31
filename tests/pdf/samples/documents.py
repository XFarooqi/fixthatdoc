"""
Documents for the page tools, marks, passwords and details. Everything in them is invented.
Usage: documents.py <folder>

twelve.pdf        12 pages with bookmarks and links. Pages 4 and 8 lie across, page 5 is turned, page 6 is cropped
twelve-new.pdf    the same without page 10, with other words on page 2 and a new drawing on page 3
annex.pdf         3 pages in another size
framed.pdf        2 pages with one rectangle each, so that the edges of what is drawn are known
extras.pdf        an attached file, a shown and a hidden layer, details in both places where a PDF can have them
signed.pdf        a file that says it is signed
long.pdf          300 pages
lock-*.pdf        twelve.pdf with a password, in every way that programs have used
junk-before.pdf   other data stands before the file. wrong-start.pdf points to a wrong place for its index,
                  and hopeless.pdf is nothing but noise
"""

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from make import (
    A4,
    Array,
    Dictionary,
    Name,
    String,
    line,
    make_field,
    make_form,
    new_page,
    photo,
    pikepdf,
    save,
    signature,
)

FOLDER = Path(sys.argv[1])
ACROSS = (0, 0, 842, 595)
LETTER = (0, 0, 612, 792)
BLUE_BOX = '0 .4 .7 RG .85 .92 1 rg {} {} 228 100 re B 0 g\n'
OPEN, OWNER = 'open me', 'boss'

XMP = """<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">With extras</rdf:li></rdf:Alt></dc:title>
<dc:creator><rdf:Seq><rdf:li>Somebody</rdf:li></rdf:Seq></dc:creator>
</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>"""


def twelve_pages(is_new=False):
    pdf = pikepdf.new()
    for number in range(1, 13):
        media = ACROSS if number in (4, 8) else A4
        shown = media
        more = {}
        if number == 5:
            more['Rotate'] = 90
        if number == 6:
            media, shown = (-50, -20, 545, 822), (20, 142, 500, 812)
            more['CropBox'] = Array(shown)
        left, top = shown[0] + 72, shown[3]
        words = 'with to compare.' if is_new and number == 2 else 'with some words to compare.'
        content = line(left, top - 90, f'Page {number} heading', 22)
        content += line(left, top - 130, f'Body text number {number} {words}')
        content += BLUE_BOX.format(left, top - 260)
        content += line(left, shown[1] + 60, f'footer {number}', 9)
        if is_new and number == 2:
            content += line(left, 400, 'A new sentence was added here.')
        if is_new and number == 3:
            content += '1 0 0 RG 1 .6 .6 rg 240 280 120 120 re B\n'
        new_page(pdf, content, media, **more)
    pages = [page.obj for page in pdf.pages]
    link = Dictionary(Type=Name.Annot, Subtype=Name.Link, Border=Array([0, 0, 1]))
    inside, outside = pikepdf.Dictionary(link), pikepdf.Dictionary(link)
    inside.Rect = Array([72, 708, 180, 724])  # around "Body text number"
    inside.Dest = Array([pages[6], Name.XYZ, 72, 774, 0])  # just above the heading
    outside.Rect = Array([72, 500, 200, 520])
    outside.A = Dictionary(S=Name.URI, URI=String('https://example.com/a'))
    pages[0].Annots = Array([pdf.make_indirect(inside), pdf.make_indirect(outside)])
    with pdf.open_outline() as outline:
        for title, number, parts in (
            ('Part one', 1, [('Section A', 2), ('Section B', 5)]),
            ('Part two', 7, [('Section C', 9)]),
        ):
            item = pikepdf.OutlineItem(title, number - 1)
            item.children.extend(pikepdf.OutlineItem(name, page - 1) for name, page in parts)
            outline.root.append(item)
    pdf.docinfo['/Title'] = 'Twelve pages'
    pdf.docinfo['/Author'] = 'Test Writer'
    if is_new:
        del pdf.pages[9]
    return pdf


def locked():
    """Every way that programs have used to lock a file. The last one opens without a password, but has limits."""
    ways = {
        'rc4-40': {'R': 2, 'aes': False, 'metadata': False},
        'rc4-128': {'R': 3, 'aes': False, 'metadata': False},
        'aes-128': {'R': 4, 'aes': True},
        'aes-256': {'R': 6},
    }
    for name, settings in ways.items():
        lock = pikepdf.Encryption(user=OPEN, owner=OWNER, **settings)
        save(twelve_pages(), FOLDER, f'lock-{name}', encryption=lock)
    limits = pikepdf.Permissions(extract=False, modify_other=False)
    lock = pikepdf.Encryption(user='', owner=OWNER, R=6, allow=limits)
    save(twelve_pages(), FOLDER, 'lock-owner', encryption=lock)


def annex(pages=3):
    pdf = pikepdf.new()
    for number in range(1, pages + 1):
        new_page(pdf, line(72, 700, f'Annex sheet {number}', 18), LETTER)
    return pdf


def framed():
    pdf = pikepdf.new()
    for x, y, width, height in ((100, 300, 200, 400), (150, 100, 300, 250)):
        new_page(pdf, f'.2 .3 .5 rg {x} {y} {width} {height} re f')
    return pdf


def extras():
    pdf = annex()
    shown, hidden = (
        pdf.make_indirect(Dictionary(Type=Name.OCG, Name=String(name)))
        for name in ('Shown', 'Hidden')
    )
    page = pdf.pages[0].obj
    page.Resources.Properties = Dictionary(Yes=shown, No=hidden)
    layers = f'/OC /Yes BDC {line(72, 600, "visible layer")} EMC '
    layers += f'/OC /No BDC {line(72, 570, "hidden layer")} EMC'
    pdf.pages[0].contents_add(pdf.make_stream(layers.encode()))
    settings = Dictionary(ON=Array([shown]), OFF=Array([hidden]), Order=Array([shown, hidden]))
    pdf.Root.OCProperties = Dictionary(OCGs=Array([shown, hidden]), D=settings)
    pdf.attachments['data.txt'] = b'attached text'
    pdf.docinfo['/Title'] = 'With extras'
    pdf.docinfo['/Author'] = 'Somebody'
    pdf.docinfo['/CreationDate'] = "D:20240102030405+05'00'"
    pdf.Root.Metadata = pdf.make_stream(XMP.encode(), Type=Name.Metadata, Subtype=Name.XML)
    return pdf


def signed():
    """Enough of a signature for the warning. There is no certificate in it."""
    pdf = annex()
    page = pdf.pages[0].obj
    seal = Dictionary(
        Type=Name.Sig,
        Filter=Name('/Adobe.PPKLite'),
        SubFilter=Name('/adbe.pkcs7.detached'),
        ByteRange=Array([0, 10, 20, 10]),
        Contents=String(b'\0' * 40),
    )
    look = make_form(pdf, '', (0, 0, 1, 1))
    field = make_field(pdf, page, [0, 0, 0, 0], look, FT=Name.Sig, T=String('Signature1'))
    field.V = pdf.make_indirect(seal)
    pdf.Root.AcroForm = Dictionary(SigFlags=3, Fields=Array([field]))
    return pdf


def misplaced():
    data = (FOLDER / 'annex.pdf').read_bytes()
    (FOLDER / 'junk-before.pdf').write_bytes(b'HTTP/1.1 200 OK\r\n\r\n' + data)
    end = data.rindex(b'startxref')
    (FOLDER / 'wrong-start.pdf').write_bytes(data[:end] + b'startxref\n12345\n%%EOF\n')
    noise = np.random.default_rng(3).bytes(3000)
    (FOLDER / 'hopeless.pdf').write_bytes(b'%PDF-1.4\n' + noise)


save(twelve_pages(), FOLDER, 'twelve')
save(twelve_pages(is_new=True), FOLDER, 'twelve-new')
save(annex(), FOLDER, 'annex')
save(framed(), FOLDER, 'framed')
save(extras(), FOLDER, 'extras')
save(signed(), FOLDER, 'signed')
save(annex(300), FOLDER, 'long')
locked()
misplaced()
photo((640, 480)).save(FOLDER / 'photo.jpg', quality=90)
signature().save(FOLDER / 'signature.png')
