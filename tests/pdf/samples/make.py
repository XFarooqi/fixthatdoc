"""What the sample scripts share: small pieces of a PDF, and pictures that are drawn by code."""

import io
import json
import zlib
from pathlib import Path

import numpy as np
import pikepdf
from pikepdf import Array, Dictionary, Name, Stream, String
from PIL import Image, ImageDraw, ImageFont

A4 = (0, 0, 595, 842)


def helvetica(pdf):
    return pdf.make_indirect(
        Dictionary(
            Type=Name.Font,
            Subtype=Name.Type1,
            BaseFont=Name.Helvetica,
            Encoding=Name.WinAnsiEncoding,
        )
    )


def line(x, y, words, size=12):
    """Drawing instructions for one line of text in the font /F1."""
    for sign in '\\()':
        words = words.replace(sign, '\\' + sign)
    return f'BT /F1 {size} Tf {x} {y} Td ({words}) Tj ET\n'


def make_resources(pdf, more=None):
    """The font /F1, and more by kind: { 'XObject': { 'Im': … } }."""
    kinds = {'Font': {'F1': helvetica(pdf)}}
    for kind, names in (more or {}).items():
        kinds.setdefault(kind, {}).update(names)
    return Dictionary(
        {
            '/' + kind: Dictionary({'/' + name: value for name, value in names.items()})
            for kind, names in kinds.items()
        }
    )


def new_page(pdf, content, box=A4, resources=None, **entries):
    """Adds a page and returns it. resources: see make_resources()."""
    if isinstance(content, str):
        content = content.encode('latin1')
    page = Dictionary(Type=Name.Page, MediaBox=Array(box), Contents=pdf.make_stream(content))
    page.Resources = make_resources(pdf, resources)
    for key, value in entries.items():
        page['/' + key] = value
    pdf.pages.append(pikepdf.Page(pdf.make_indirect(page)))
    return pdf.pages[-1].obj


def make_form(pdf, content, box, resources=None):
    """A form XObject: drawing instructions that several places can use."""
    stream = pdf.make_stream(content.encode('latin1'))
    stream.Type = Name.XObject
    stream.Subtype = Name.Form
    stream.BBox = Array(box)
    stream.Resources = make_resources(pdf, resources)
    return pdf.make_indirect(stream)


def make_field(pdf, page, rect, looks, **entries):
    """Adds the place of a form field to a page. looks: what it shows, a form XObject or one for every state."""
    field = pdf.make_indirect(
        Dictionary(
            Type=Name.Annot,
            Subtype=Name.Widget,
            Rect=Array(rect),
            F=4,
            P=page,
            AP=Dictionary(N=looks),
        )
    )
    for key, value in entries.items():
        field['/' + key] = value
    page.Annots = page.get('/Annots', Array())
    page.Annots.append(field)
    return field


def make_picture(pdf, data, size, space=Name.DeviceRGB, bits=8, filter=None, **entries):
    """A picture. Without a filter the data is packed here."""
    if filter is None:
        data, filter = zlib.compress(data, 9), Name.FlateDecode
    stream = Stream(pdf, data)
    stream.Type = Name.XObject
    stream.Subtype = Name.Image
    stream.Width, stream.Height = size
    stream.Filter = filter
    if space is not None:
        stream.ColorSpace = space
    if bits:
        stream.BitsPerComponent = bits
    for key, value in entries.items():
        stream['/' + key] = value
    return pdf.make_indirect(stream)


def jpeg(image, quality=90, **options):
    data = io.BytesIO()
    image.save(data, 'JPEG', quality=quality, **options)
    return data.getvalue()


def picture_with_lines(size, lines, letter_size=36):
    """A light picture with fine texture and some lines of text. lines: [(y, words, colour)]."""
    image = Image.new('RGB', size, 'white')
    draw = ImageDraw.Draw(image)
    for x in range(0, size[0], 8):
        draw.line([(x, 0), (x, size[1])], fill=(255 - x // 8, 230, 200 + x // 16))
    font = ImageFont.load_default(letter_size)
    for y, words, colour in lines:
        draw.text((40, y), words, fill=colour, font=font)
    return image


def photo(size, seed=1, noise=10):
    """Something like a photo: soft colours, and grain that makes its JPEG file as large as that of a camera."""
    width, height = size
    random = np.random.default_rng(seed)
    down, across = np.mgrid[0:height, 0:width]
    waves = [
        125
        + 60 * np.sin(across / width * (5 + tone) + seed)
        + 50 * np.cos(down / height * 4 + tone)
        for tone in range(3)
    ]
    grain = random.normal(0, noise, (height, width, 1)) + random.normal(0, 3, (height, width, 3))
    return Image.fromarray((np.dstack(waves) + grain).clip(0, 255).astype('uint8'))


def signature():
    """Ink on nothing: a picture that is see-through around the line."""
    image = Image.new('RGBA', (300, 120), (0, 0, 0, 0))
    corners = [(10, 90), (80, 20), (120, 100), (200, 30), (290, 80)]
    ImageDraw.Draw(image).line(corners, fill=(10, 20, 120, 255), width=6)
    return image


def shown_at(page, box):
    """Where a box of the page stands on the screen: { x, y, w, h } as parts of the page that is shown."""
    media = [float(value) for value in page.MediaBox]
    crop = [float(value) for value in page.get('/CropBox', page.MediaBox)]
    left, bottom = max(media[0], crop[0]), max(media[1], crop[1])
    right, top = min(media[2], crop[2]), min(media[3], crop[3])
    width, height = right - left, top - bottom
    corners = []
    for x, y in ((box[0], box[1]), (box[2], box[3])):
        across, up = (x - left) / width, (y - bottom) / height
        turned = {
            0: (across, 1 - up),
            90: (up, across),
            180: (1 - across, up),
            270: (1 - up, 1 - across),
        }
        corners.append(turned[int(page.get('/Rotate', 0)) % 360])
    (x0, y0), (x1, y1) = corners
    return {'x': min(x0, x1), 'y': min(y0, y1), 'w': abs(x1 - x0), 'h': abs(y1 - y0)}


def save(pdf, folder, name, boxes=None, **options):
    """
    Writes a sample, always with the same bytes. boxes: { list: [(page number from 0, box of the page)] },
    which are saved beside it for the option "boxes" of a case.
    """
    folder = Path(folder)
    assert not (folder / (name + '.pdf')).exists(), f'another script makes {name}.pdf, too'
    options = {'fix_metadata_version': False, **options}  # or pikepdf writes the properties anew
    pdf.save(folder / (name + '.pdf'), deterministic_id=not options.get('encryption'), **options)
    if boxes:
        lists = {
            title: [
                {'page': number, **shown_at(pdf.pages[number].obj, box)} for number, box in entries
            ]
            for title, entries in boxes.items()
        }
        (folder / (name + '.boxes.json')).write_text(json.dumps(lists))


__all__ = [
    'A4',
    'Array',
    'Dictionary',
    'Name',
    'String',
    'helvetica',
    'jpeg',
    'line',
    'make_field',
    'make_form',
    'make_picture',
    'new_page',
    'photo',
    'picture_with_lines',
    'pikepdf',
    'save',
    'shown_at',
    'signature',
]
