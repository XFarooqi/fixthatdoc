"""
pictures.pdf: one page for each way in which a PDF can hold a picture. Each picture has a secret line between two
public ones.
Usage: picture_kinds.py <folder>
"""

import base64
import io
import json
import sys
from pathlib import Path

import numpy as np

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
from PIL import Image, ImageCms

FOLDER = Path(sys.argv[1])
SIZE = (800, 300)
LINES = [
    (30, 'PUBLIC heading 777', (20, 40, 160)),
    (120, 'SECRET 42101-1234567-1', (160, 0, 0)),
    (210, 'PUBLIC footer 888', (0, 90, 0)),
]
UPRIGHT = '400 0 0 150 100 500 cm'
SECRET_LINE = (100, 545, 450, 594)  # of a picture that is drawn upright

pdf = pikepdf.new()
titles = []
boxes = []

colour = picture_with_lines(SIZE, LINES, 46)
gray = colour.convert('L')
two_tone = gray.point(lambda value: 0 if value < 150 else 255).convert('1')
colour_bytes = colour.tobytes()
gray_bytes = gray.tobytes()
two_tone_bytes = np.packbits(np.asarray(two_tone).astype('uint8'), axis=1).tobytes()


def inverted(data):
    return bytes(255 - value for value in data)


def add(title, picture, placed=UPRIGHT, box=SECRET_LINE, content=None):
    if content is None:
        frame = '0.9 0.95 1 rg 80 480 460 190 re f 0 0.3 0.6 rg '
        content = frame + f'q {placed} /Im Do Q 0 g ' + line(100, 400, title, 14)
    new_page(pdf, content, resources={'XObject': {'Im': picture}})
    boxes.append((len(titles), box))
    titles.append(title)


def picture(data, space=Name.DeviceRGB, bits=8, filter=None, **entries):
    return make_picture(pdf, data, SIZE, space, bits, filter, **entries)


def jpeg2000(image):
    data = io.BytesIO()
    image.save(data, 'JPEG2000', quality_mode='rates', quality_layers=[8])
    return data.getvalue()


def fax(image):
    """The packing of scanners in black and white, taken out of a TIFF file, and whether 1 means black in it."""
    data = io.BytesIO()
    image.save(data, 'TIFF', compression='group4', strip_size=10**9)
    tags = Image.open(io.BytesIO(data.getvalue())).tag_v2
    start, length = tags[273][0], tags[279][0]
    return data.getvalue()[start : start + length], tags.get(262) == 1


def jpegs():
    add('JPEG', picture(jpeg(colour), filter=Name.DCTDecode))
    add('JPEG of low quality', picture(jpeg(colour, 35), filter=Name.DCTDecode))
    add('JPEG in grey', picture(jpeg(gray), Name.DeviceGray, filter=Name.DCTDecode))
    inks = {'filter': Name.DCTDecode, 'Decode': Array([1, 0] * 4)}
    add('JPEG in CMYK', picture(jpeg(colour.convert('CMYK')), Name.DeviceCMYK, **inks))
    packed = base64.a85encode(jpeg(colour)) + b'~>'
    twice = Array([Name.ASCII85Decode, Name.DCTDecode])
    add('JPEG in letters', picture(packed, filter=twice))
    mask = picture(inverted(gray_bytes), Name.DeviceGray)
    add('JPEG with a soft mask', picture(jpeg(colour), filter=Name.DCTDecode, SMask=mask))
    add('JPEG 2000', picture(jpeg2000(colour), filter=Name.JPXDecode))
    add('JPEG 2000 in grey', picture(jpeg2000(gray), Name.DeviceGray, filter=Name.JPXDecode))
    add('JPEG 2000 with its own colours', picture(jpeg2000(colour), None, None, Name.JPXDecode))


def two_tones():
    add('two tones', picture(two_tone_bytes, Name.DeviceGray, 1))
    add(
        'two tones, turned around',
        picture(inverted(two_tone_bytes), Name.DeviceGray, 1, Decode=Array([1, 0])),
    )
    data, one_is_black = fax(two_tone)
    width, height = SIZE

    def scan(space, one_is_black, **entries):
        settings = Dictionary(K=-1, Columns=width, Rows=height, BlackIs1=one_is_black)
        return picture(data, space, 1, Name.CCITTFaxDecode, DecodeParms=settings, **entries)

    backwards = {'one_is_black': not one_is_black, 'Decode': Array([1, 0])}
    add('scan', scan(Name.DeviceGray, one_is_black))
    add('scan, turned around', scan(Name.DeviceGray, **backwards))
    ink_and_paper = String(bytes([120, 0, 0, 255, 250, 200]))
    palette = Array([Name.Indexed, Name.DeviceRGB, 1, ink_and_paper])
    add('scan in two colours', scan(palette, one_is_black))
    add('stencil', picture(two_tone_bytes, None, 1, ImageMask=True))
    add(
        'stencil, turned around',
        picture(inverted(two_tone_bytes), None, 1, ImageMask=True, Decode=Array([1, 0])),
    )
    add('scan as a stencil', scan(None, one_is_black, ImageMask=True))
    add('scan as a stencil, turned around', scan(None, ImageMask=True, **backwards))


def exact_samples():
    add('RGB', picture(colour_bytes))
    wide = np.repeat(np.frombuffer(colour_bytes, 'uint8'), 2).tobytes()
    add('RGB with 16 bits', picture(wide, bits=16))
    few = colour.quantize(16)
    numbers = np.asarray(few)
    pairs = ((numbers[:, 0::2] << 4) | numbers[:, 1::2]).astype('uint8').tobytes()
    palette = bytes(few.getpalette()[:48])
    space = Array([Name.Indexed, Name.DeviceRGB, len(palette) // 3 - 1, String(palette)])
    add('palette with 4 bits', picture(pairs, space, 4))
    stencil = picture(two_tone_bytes, None, 1, ImageMask=True)
    add('RGB with a stencil as mask', picture(colour_bytes, Mask=stencil))
    light = Array([250, 255, 225, 235, 195, 255])
    add('RGB with a colour that is see-through', picture(colour_bytes, Mask=light))
    add('CMYK', picture(colour.convert('CMYK').tobytes(), Name.DeviceCMYK))


def other_colours():
    def program(inputs, source):
        return pdf.make_stream(
            source.encode(),
            FunctionType=4,
            Domain=Array([0, 1] * inputs),
            Range=Array([0, 1] * 3),
        )

    orange = '{1 exch sub dup dup 0.5 mul 0.5 add exch 0.2 mul 0.8 add exch 3 1 roll}'
    spot = Array([Name.Separation, Name('/Orange'), Name.DeviceRGB, program(1, orange)])
    add('spot colour', picture(inverted(gray_bytes), spot))
    inks = np.zeros((SIZE[1], SIZE[0], 5), 'uint8')
    inks[..., 0] = 255 - np.asarray(gray)
    inks[..., 4] = 30
    names = Array([Name('/' + letter) for letter in 'ABCDE'])
    first_only = program(5, '{pop pop pop pop 1 exch sub dup dup}')
    add(
        'five inks',
        picture(inks.tobytes(), Array([Name.DeviceN, names, Name.DeviceRGB, first_only])),
    )
    lab = Dictionary(WhitePoint=Array([0.95, 1, 1.09]), Range=Array([-100, 100, -100, 100]))
    add('measured colours', picture(colour_bytes, Array([Name.Lab, lab])))
    profile = pdf.make_stream(
        ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes(), N=3
    )
    add('colour profile', picture(colour_bytes, Array([Name.ICCBased, profile])))


def places():
    plain = picture(colour_bytes)
    add('mirrored', plain, '-400 0 0 150 500 500 cm', (150, 545, 500, 594))
    add('upside down', plain, '400 0 0 -150 100 650 cm', (100, 556, 450, 605))
    add('on its side', plain, '0 400 -150 0 300 300 cm', (206, 300, 255, 650))
    add('slanted', plain, '346 200 -75 130 150 400 cm', (200, 460, 480, 640))
    add('tiny pixels', plain, '40 0 0 15 100 500 cm', (100, 504.5, 135, 509.4))
    form = make_form(
        pdf, 'q 400 0 0 150 0 0 cm /Im Do Q', (0, 0, 400, 150), {'XObject': {'Im': plain}}
    )
    twice = 'q 1 0 0 1 100 500 cm /Im Do Q q 1 0 0 1 100 200 cm /Im Do Q '
    title = 'in a form that is drawn twice'
    add(title, form, content=twice + line(100, 400, title, 14))
    small = colour.resize((80, 30)).tobytes().hex()
    title = 'inside the instructions'
    inline = f'q 400 0 0 150 100 500 cm BI /W 80 /H 30 /BPC 8 /CS /RGB /F /AHx ID {small}> EI Q '
    add(title, plain, content=inline + line(100, 400, title, 14))


for make in (jpegs, two_tones, exact_samples, other_colours, places):
    make()
save(pdf, FOLDER, 'pictures', {'secret lines': boxes})
(FOLDER / 'pictures.titles.json').write_text(json.dumps(titles))
