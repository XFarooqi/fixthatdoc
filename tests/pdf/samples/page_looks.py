"""
looks.pdf: one page for each kind of content that a program could lose when it rewrites a page. On every page the
words MARKME secret stand in the same place.
Usage: page_looks.py <folder>
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from make import Array, Dictionary, Name, String, line, new_page, pikepdf, save

FOLDER = Path(sys.argv[1])
SIZE = (0, 0, 400, 800)
RED, GREEN, BLUE = (1, 0, 0), (0, 0.6, 0), (0, 0, 1)

pdf = pikepdf.new()
titles = []


def add(title, content, **resources):
    words = line(60, 740, 'MARKME secret', 14) + line(60, 60, title, 10)
    new_page(pdf, words + content, SIZE, resources)
    titles.append(title)


def between(first, second):
    """A function that goes from one colour to another."""
    return Dictionary(FunctionType=2, Domain=Array([0, 1]), C0=Array(first), C1=Array(second), N=1)


def shading(kind, coordinates, space=Name.DeviceRGB, colours=(RED, BLUE)):
    return Dictionary(
        ShadingType=kind,
        ColorSpace=space,
        Coords=Array(coordinates),
        Function=between(*colours),
        Extend=Array([True, True]),
    )


def stream(content, **entries):
    part = pdf.make_stream(content)
    for key, value in entries.items():
        part['/' + key] = value
    return part


def picture(data, width, height, bits=8, **entries):
    return stream(
        bytes(data),
        Type=Name.XObject,
        Subtype=Name.Image,
        Width=width,
        Height=height,
        BitsPerComponent=bits,
        **entries,
    )


def colours():
    add('colours: RGB, grey, CMYK', (
        '1 0 0 rg 50 600 80 60 re f .5 g 150 600 80 60 re f 0 1 1 0 k 250 600 80 60 re f '
        '1 0 0 0 K 4 w 50 500 80 60 re S'
    ))  # fmt: skip
    add('text in CMYK', 'BT 0 1 1 0 k /F1 40 Tf 60 600 Td (CMYK red) Tj ET')
    spot = Array([Name.Separation, Name('/Spot'), Name.DeviceRGB, between((1, 1, 1), GREEN)])
    add(
        'spot colour',
        '/Spot cs 1 scn 50 600 200 60 re f /Spot cs .4 scn 50 500 200 60 re f',
        ColorSpace={'Spot': spot},
    )
    two_inks = Array([
        Name.DeviceN,
        Array([Name('/A'), Name('/B')]),
        Name.DeviceRGB,
        stream(b'{ 0 }', FunctionType=4, Domain=Array([0, 1] * 2), Range=Array([0, 1] * 3)),
    ])  # fmt: skip
    add('two inks', '/Inks cs .8 .2 scn 50 600 200 60 re f', ColorSpace={'Inks': two_inks})
    white = Array([0.9505, 1, 1.089])
    lab = Dictionary(WhitePoint=white, Range=Array([-100, 100, -100, 100]))
    add(
        'measured colours',
        '/Lab cs 60 60 40 sc 50 600 200 60 re f /Cal cs .1 .7 .2 sc 50 500 200 60 re f',
        ColorSpace={
            'Lab': Array([Name.Lab, lab]),
            'Cal': Array([Name.CalRGB, Dictionary(WhitePoint=white)]),
        },
    )


def gradients_and_patterns():
    along = shading(2, [50, 0, 350, 0])
    add('gradient', 'q 50 550 300 100 re W n /Along sh Q', Shading={'Along': along})
    around = shading(3, [200, 600, 10, 200, 600, 90])
    around.Extend = Array([False, False])
    add('round gradient', '/Around sh', Shading={'Around': around})
    tile = stream(
        b'1 0 0 rg 0 0 5 5 re f 0 0 1 rg 5 5 5 5 re f',
        Type=Name.Pattern,
        PatternType=1,
        PaintType=1,
        TilingType=1,
        BBox=Array([0, 0, 10, 10]),
        XStep=10,
        YStep=10,
        Resources=Dictionary(),
    )
    add('tiles', '/Pattern cs /Tile scn 50 550 300 100 re f', Pattern={'Tile': tile})
    add(
        'area and text filled with a gradient',
        '/Pattern cs /Fill scn 50 550 300 100 re f BT /F1 60 Tf 60 440 Td (Grad) Tj ET',
        Pattern={'Fill': Dictionary(Type=Name.Pattern, PatternType=2, Shading=along)},
    )


def lines_and_areas():
    add('dashes, ends and corners of lines', (
        '[12 6] 0 d 6 w 1 J 1 j 0 .5 0 RG 50 600 m 200 660 l 350 600 l S '
        '[] 0 d 2 J 2 j 10 w 50 480 m 200 540 l 350 480 l S'
    ))  # fmt: skip
    add('holes and curves', (
        '0 .5 .5 rg 50 500 200 200 re 100 550 100 100 re f* 300 600 m 350 700 380 500 300 500 c b*'
    ))  # fmt: skip
    add('clipped to a triangle', (
        'q 200 600 m 350 500 l 50 500 l h W n .8 .2 .2 rg 0 400 400 400 re f Q'
    ))  # fmt: skip
    add('clipped to letters', (
        'q BT /F1 80 Tf 7 Tr 50 560 Td (CLIP) Tj ET 0 .3 .9 rg 0 400 400 200 re f Q'
    ))  # fmt: skip
    add('Q without q, and q without Q', (
        '1 0 0 rg 50 600 80 60 re f Q 0 0 1 rg 150 600 80 60 re f '
        'q .5 0 0 .5 0 0 cm 0 1 0 rg 500 1200 80 60 re f'
    ))  # fmt: skip


def transparency():
    see_through = Dictionary(ca=0.3, CA=0.3)
    multiply = Dictionary(BM=Name.Multiply)
    add(
        'see-through and multiplied',
        '1 0 0 rg 50 550 200 100 re f q /Half gs 0 0 1 rg 100 500 200 100 re f Q '
        'q /Times gs 1 1 0 rg 150 600 150 100 re f Q',
        ExtGState={'Half': see_through, 'Times': multiply},
    )
    fade = shading(2, [50, 0, 350, 0], Name.DeviceGray, ((0,), (1,)))
    group = stream(
        b'/Fade sh',
        Type=Name.XObject,
        Subtype=Name.Form,
        BBox=Array(SIZE),
        Group=Dictionary(S=Name.Transparency, CS=Name.DeviceGray),
        Resources=Dictionary(Shading=Dictionary(Fade=fade)),
    )
    mask = Dictionary(SMask=Dictionary(S=Name.Luminosity, G=pdf.make_indirect(group)))
    add('soft mask', 'q /Soft gs 0 .4 0 rg 50 550 300 100 re f Q', ExtGState={'Soft': mask})


def text():
    add('outlined, filled and invisible text', (
        'BT /F1 50 Tf 1 Tr 50 620 Td 1 0 0 RG (Stroke) Tj ET '
        'BT 2 Tr 0 1 0 rg 0 0 1 RG /F1 50 Tf 50 540 Td (Both) Tj ET '
        'BT 3 Tr /F1 50 Tf 50 460 Td (Hidden) Tj ET'
    ))  # fmt: skip
    add('spaces between letters and words', (
        'BT /F1 20 Tf 5 Tc 50 620 Td (Letters apart) Tj ET '
        'BT 0 Tc 20 Tw /F1 20 Tf 50 580 Td (words far apart) Tj ET '
        'BT 0 Tw 60 Tz /F1 20 Tf 50 540 Td (narrow text) Tj ET '
        'BT 100 Tz /F1 20 Tf 50 500 Td (up) Tj 8 Ts (rise) Tj 0 Ts (down) Tj ET '
        'BT /F1 20 Tf 50 460 Td [(K) -500 (E) 200 (RN)] TJ ET'
    ))  # fmt: skip
    add('turned, slanted and scaled text', (
        'BT /F1 20 Tf .7 .7 -.7 .7 100 500 Tm (Turned text) Tj ET '
        'BT /F1 20 Tf 1 0 .5 1 50 440 Tm (Slanted text) Tj ET '
        'BT /F1 1 Tf 30 0 0 30 50 380 Tm (Scaled) Tj ET'
    ))  # fmt: skip
    drawn_font = Dictionary(
        Type=Name.Font,
        Subtype=Name.Type3,
        FontBBox=Array([0, 0, 100, 100]),
        FontMatrix=Array([0.01, 0, 0, 0.01, 0, 0]),
        FirstChar=97,
        LastChar=98,
        Widths=Array([100, 100]),
        Encoding=Dictionary(
            Type=Name.Encoding, Differences=Array([97, Name('/square'), Name('/triangle')])
        ),
        CharProcs=Dictionary(
            square=stream(b'100 0 0 0 100 100 d1 0 0 80 80 re f'),
            triangle=stream(b'100 0 d0 1 0 0 rg 0 0 m 40 80 l 80 0 l f'),
        ),
        Resources=Dictionary(),
    )
    add(
        'letters that are drawings',
        'BT 0 0 1 rg /Drawn 40 Tf 50 600 Td (abab) Tj ET',
        Font={'Drawn': pdf.make_indirect(drawn_font)},
    )


def parts():
    form = stream(
        b'0 1 1 0 k 0 0 100 50 re f /Along sh BT /F1 12 Tf 5 5 Td (in a form) Tj ET',
        Type=Name.XObject,
        Subtype=Name.Form,
        BBox=Array([0, 0, 120, 60]),
        Resources=Dictionary(
            Font=pdf.pages[0].obj.Resources.Font,
            Shading=Dictionary(Along=shading(2, [60, 0, 120, 0])),
        ),
    )
    add('form with CMYK and a gradient', 'q 2 0 0 2 50 500 cm /Part Do Q', XObject={'Part': form})
    off = pdf.make_indirect(Dictionary(Type=Name.OCG, Name=String('Layer that is off')))
    on = pdf.make_indirect(Dictionary(Type=Name.OCG, Name=String('Layer that is on')))
    pdf.Root.OCProperties = Dictionary(
        OCGs=Array([off, on]),
        D=Dictionary(OFF=Array([off]), ON=Array([on]), Order=Array([off, on])),
    )
    add(
        'layers',
        '/OC /Off BDC 1 0 0 rg 50 600 100 60 re f BT /F1 20 Tf 60 560 Td (HIDDEN) Tj ET EMC '
        '/OC /On BDC 0 1 0 rg 200 600 100 60 re f EMC',
        Properties={'Off': off, 'On': on},
    )


def pictures():
    pixels = b'\xff\x00\x00\x00\xff\x00\x00\x00\xff\xff\xff\x00'
    add(
        'picture inside the instructions',
        'q 200 0 0 100 50 550 cm BI /W 2 /H 2 /BPC 8 /CS /RGB ID '
        + pixels.decode('latin1')
        + ' EI Q',
    )
    palette = String(bytes([255, 0, 0, 0, 255, 0, 0, 0, 255, 200, 200, 0]))
    inks = [0, 255, 255, 0, 255, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255]
    add(
        'pictures: RGB, stencil, CMYK, palette',
        'q 100 0 0 100 50 550 cm /Rgb Do Q q .8 0 .8 rg 100 0 0 100 170 550 cm /Stencil Do Q '
        'q 100 0 0 100 50 430 cm /Cmyk Do Q q 100 0 0 100 170 430 cm /Palette Do Q',
        XObject={
            'Rgb': picture([*pixels[:9], 0, 0, 0], 2, 2, ColorSpace=Name.DeviceRGB),
            'Stencil': picture([0b10101010, 0b01010101], 8, 2, bits=1, ImageMask=True),
            'Cmyk': picture(inks, 2, 2, ColorSpace=Name.DeviceCMYK),
            'Palette': picture(
                [0, 1, 2, 3], 2, 2, ColorSpace=Array([Name.Indexed, Name.DeviceRGB, 3, palette])
            ),
        },
    )


for make in (
    colours,
    gradients_and_patterns,
    lines_and_areas,
    transparency,
    text,
    parts,
    pictures,
):
    make()
marks = [(number, (58, 736, 170, 754)) for number in range(len(titles))]
save(pdf, FOLDER, 'looks', {'words': marks})
(FOLDER / 'looks.titles.json').write_text(json.dumps(titles))
