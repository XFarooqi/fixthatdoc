"""
Colours and large pictures, for "Compress PDF" and "Greyscale PDF". Everything in them is invented.
Usage: colours.py <folder>

colour.pdf           one page with every way to give a colour: words, areas, a gradient, a pattern, pictures
colour-program.pdf   the same with a colour that is calculated by a small program (PostScript)
inks.pdf             printing colours only, as from a print shop: words, areas, a JPEG and a picture without loss
grey.pdf             nothing but shades of grey
photos.pdf           three pages with a large photo each. Page 3 is turned
scan.pdf             a page from a scanner: one grey picture with small letters
"""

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
    photo,
    pikepdf,
    save,
)
from PIL import Image, ImageDraw, ImageFont

FOLDER = Path(sys.argv[1])


def drawn(name, x, y, width, height):
    return f'q {width} 0 0 {height} {x} {y} cm /{name} Do Q\n'


def spot_colour(pdf, is_program=False):
    if is_program:
        function = pdf.make_stream(
            b'{ dup 0.5 mul exch 0 exch 0.2 }',
            FunctionType=4,
            Domain=Array([0, 1]),
            Range=Array([0, 1] * 4),
        )
    else:
        ends = {'C0': Array([0, 0, 0, 0]), 'C1': Array([0, 1, 0.8, 0])}
        function = Dictionary(FunctionType=2, Domain=Array([0, 1]), N=1, **ends)
    return Array([Name.Separation, Name.Warm, Name.DeviceCMYK, function])


def every_colour(is_program=False):
    pdf = pikepdf.new()
    image = photo((300, 200))
    few = image.quantize(32)
    palette = String(bytes(few.getpalette()[:96]))
    inks = photo((200, 120), 2).convert('CMYK')
    pictures = {
        'Jpeg': make_picture(pdf, jpeg(image, 88), image.size, filter=Name.DCTDecode),
        'Exact': make_picture(pdf, image.tobytes(), image.size),
        'Few': make_picture(
            pdf, few.tobytes(), few.size, Array([Name.Indexed, Name.DeviceRGB, 31, palette])
        ),
        'Inks': make_picture(pdf, inks.tobytes(), inks.size, Name.DeviceCMYK),
        'Form': make_form(pdf, '0 .6 .2 rg 0 0 80 40 re f', (0, 0, 80, 40)),
    }
    red_to_blue = {'C0': Array([1, 0, 0]), 'C1': Array([0, 0, 1])}
    gradient = Dictionary(
        ShadingType=2,
        ColorSpace=Name.DeviceRGB,
        Coords=Array([0, 0, 200, 0]),
        Function=Dictionary(FunctionType=2, Domain=Array([0, 1]), N=1, **red_to_blue),
        Extend=Array([True, True]),
    )
    tile = pdf.make_stream(
        b'1 0 0 rg 0 0 6 6 re f',
        Type=Name.Pattern,
        PatternType=1,
        PaintType=1,
        TilingType=1,
        BBox=Array([0, 0, 12, 12]),
        XStep=12,
        YStep=12,
        Resources=Dictionary(),
    )
    content = '1 0 0 rg ' + line(60, 780, 'Red words', 24)
    content += '0 .8 .9 .1 k ' + line(60, 740, 'Ink words', 24)
    content += '/Spot cs .8 scn 60 660 120 50 re f\n'
    content += 'q 200 660 200 50 re W n 1 0 0 1 200 660 cm /Gradient sh Q\n'
    content += '0 0 1 RG 4 w 420 660 100 50 re S\n'
    content += drawn('Jpeg', 60, 480, 240, 160) + drawn('Exact', 320, 480, 240, 160)
    content += drawn('Few', 60, 300, 240, 160) + drawn('Inks', 320, 300, 200, 120)
    content += 'q 1 0 0 1 60 220 cm /Form Do Q\n/Pattern cs /Tile scn 200 200 120 60 re f'
    kinds = {
        'XObject': pictures,
        'ColorSpace': {'Spot': spot_colour(pdf, is_program)},
        'Shading': {'Gradient': gradient},
        'Pattern': {'Tile': pdf.make_indirect(tile)},
    }
    new_page(pdf, content, resources=kinds)
    return pdf


def printing_inks():
    pdf = pikepdf.new()
    image = photo((1500, 1000), 5).convert('CMYK')
    small = photo((300, 200), 6).convert('CMYK')
    turned_around = {'filter': Name.DCTDecode, 'Decode': Array([1, 0] * 4)}  # as Photoshop does it
    pictures = {
        'Jpeg': make_picture(pdf, jpeg(image, 95), image.size, Name.DeviceCMYK, **turned_around),
        'Exact': make_picture(pdf, small.tobytes(), small.size, Name.DeviceCMYK),
    }
    content = '0 .8 .9 .1 k ' + line(60, 780, 'Printed words', 24)
    content += '1 0 0 0 k 60 700 90 50 re f 0 1 0 0 k 170 700 90 50 re f\n'
    content += '0 0 1 0 k 280 700 90 50 re f 0 0 0 1 k 390 700 90 50 re f\n'
    content += drawn('Jpeg', 60, 360, 480, 320) + drawn('Exact', 60, 120, 300, 200)
    new_page(pdf, content, resources={'XObject': pictures})
    return pdf


def grey():
    pdf = pikepdf.new()
    image = photo((400, 300), 7).convert('L')
    picture = make_picture(pdf, jpeg(image), image.size, Name.DeviceGray, filter=Name.DCTDecode)
    content = '.3 g ' + line(60, 780, 'Grey words', 24) + '.7 G 3 w 60 700 200 40 re S\n'
    new_page(pdf, content + drawn('Im', 60, 300, 400, 300), resources={'XObject': {'Im': picture}})
    return pdf


def photos():
    pdf = pikepdf.new()
    pdf.docinfo['/Title'] = 'Photo report'
    for number in range(1, 4):
        image = photo((1800, 1200), number, noise=14)
        picture = make_picture(pdf, jpeg(image, 95), image.size, filter=Name.DCTDecode)
        content = line(60, 780, f'Report page {number}', 22)
        for row in range(14):
            content += line(60, 740 - row * 16, f'{row + 1}. Small text must stay sharp.', 9)
        content += '0 0.4 0.7 RG 2 w 60 500 m 535 500 l S\n' + drawn('Im', 60, 160, 475, 316)
        turned = {'Rotate': 90} if number == 3 else {}
        new_page(pdf, content, resources={'XObject': {'Im': picture}}, **turned)
    return pdf


def scan():
    """300 pixels for an inch, with the grain of paper."""
    size = (2480, 3508)
    image = Image.new('L', size, 238)
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(42)
    for row in range(34):
        words = f'Line {row + 1}: total due 1,{row:03d}.50, reference {row * 7919 % 100000}'
        draw.text((220, 260 + row * 88), words, fill=35, font=font)
    grain = np.random.default_rng(1).normal(0, 4, (size[1], size[0]))
    image = Image.fromarray((np.asarray(image) + grain).clip(0, 255).astype('uint8'))
    pdf = pikepdf.new()
    picture = make_picture(pdf, jpeg(image, 92), size, Name.DeviceGray, filter=Name.DCTDecode)
    new_page(pdf, drawn('Im', 0, 0, 595, 842), resources={'XObject': {'Im': picture}})
    return pdf


save(every_colour(), FOLDER, 'colour')
save(every_colour(is_program=True), FOLDER, 'colour-program')
save(printing_inks(), FOLDER, 'inks')
save(grey(), FOLDER, 'grey')
save(photos(), FOLDER, 'photos')
save(scan(), FOLDER, 'scan')
