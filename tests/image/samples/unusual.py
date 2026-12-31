"""Makes picture files that programs write rarely, but that people do have: unusual TIFF files, files that were
cut off, PNG files that ask to be turned, print resolutions in unusual places and wrong file endings.

    python -I unusual.py <samples folder>
"""

import struct
import sys
import zlib
from pathlib import Path

import numpy as np
from PIL import Image, TiffImagePlugin

OUT = Path(sys.argv[1])
WIDTH, HEIGHT = 320, 240

SHORT, LONG, RATIONAL = 3, 4, 5
SIZES = {SHORT: 2, LONG: 4, RATIONAL: 8}
FORMATS = {SHORT: 'H', LONG: 'I', RATIONAL: 'II'}

RGB, CMYK, YCBCR = 2, 5, 6
WHITE_IS_ZERO, BLACK_IS_ZERO = 0, 1


def picture():
    """Four coloured quarters with a soft pattern, so that a turned or mirrored copy is easy to tell."""
    y, x = np.mgrid[0:HEIGHT, 0:WIDTH]
    waves = 18 * np.sin(x / 7) + 18 * np.cos(y / 5)
    quarters = np.array([[(205, 60, 50), (50, 170, 60)], [(60, 70, 200), (215, 200, 60)]])
    colors = quarters[(y >= HEIGHT // 2).astype(int), (x >= WIDTH // 2).astype(int)]
    return Image.fromarray((colors + waves[..., None]).clip(0, 255).astype('uint8'))


def tiff(name, strips, bits, channels, ink, planes=False, rows=HEIGHT, more=()):
    """Writes a TIFF file by hand, because Pillow does not know all kinds of them."""
    fields = [
        (256, LONG, [WIDTH]),
        (257, LONG, [HEIGHT]),
        (258, SHORT, [bits] * channels),
        (259, SHORT, [1]),  # not compressed
        (262, SHORT, [ink]),
        (273, LONG, None),  # where the strips are, known at the end
        (277, SHORT, [channels]),
        (278, LONG, [rows]),
        (279, LONG, [len(strip) for strip in strips]),
        (284, SHORT, [2 if planes else 1]),
        *more,
    ]
    fields.sort(key=lambda field: field[0])
    directory_end = 8 + 2 + 12 * len(fields) + 4
    values_length = sum(
        SIZES[kind] * len(values or strips)
        for _, kind, values in fields
        if SIZES[kind] * len(values or strips) > 4
    )
    starts = []
    at = directory_end + values_length
    for strip in strips:
        starts.append(at)
        at += len(strip)
    entries = b''
    outside = b''
    for number, kind, values in fields:
        values = values or starts
        packed = b''.join(struct.pack('<' + FORMATS[kind][:1], value) for value in values)
        if len(packed) > 4:
            place = struct.pack('<I', directory_end + len(outside))
            outside += packed
        else:
            place = packed.ljust(4, b'\0')
        entries += struct.pack('<HHI', number, kind, len(values)) + place
    header = b'II*\0' + struct.pack('<IH', 8, len(fields))
    (OUT / name).write_bytes(header + entries + bytes(4) + outside + b''.join(strips))


def tiff_kinds(photo):
    rgb = np.asarray(photo)
    grey = np.asarray(photo.convert('L'))
    fading = np.tile(np.linspace(0, 255, WIDTH).astype('uint8'), (HEIGHT, 1))
    sixteen = lambda samples: (samples.astype('<u2') * 257).tobytes()

    ink = np.asarray(photo.convert('CMYK'))
    tiff('cmyk.tif', [ink.tobytes()], 8, 4, CMYK)
    tiff('cmyk16.tif', [sixteen(ink)], 16, 4, CMYK)
    photo.convert('CMYK').save(OUT / 'cmyk_lzw.tif', compression='tiff_lzw')
    ycbcr = np.asarray(photo.convert('YCbCr'))
    tiff('ycbcr.tif', [ycbcr.tobytes()], 8, 3, YCBCR, more=[(530, SHORT, [1, 1])])
    small = ycbcr[::2, ::2, 1:]
    y = ycbcr[..., 0]
    blocks = np.dstack([y[::2, ::2], y[::2, 1::2], y[1::2, ::2], y[1::2, 1::2], small])
    tiff('ycbcr_small_colors.tif', [blocks.tobytes()], 8, 3, YCBCR)
    planes = [rgb[..., channel].tobytes() for channel in range(3)]
    tiff('planes.tif', planes, 8, 3, RGB, planes=True)
    strips = [
        rgb[top : top + 100, :, c].tobytes() for c in range(3) for top in range(0, HEIGHT, 100)
    ]
    tiff('planes_in_strips.tif', strips, 8, 3, RGB, planes=True, rows=100)

    halves = grey >> 4
    pairs = lambda values: ((values[:, 0::2] << 4) | values[:, 1::2]).tobytes()
    tiff('grey4.tif', [pairs(halves)], 4, 1, BLACK_IS_ZERO)
    tiff('grey4_inverted.tif', [pairs(15 - halves)], 4, 1, WHITE_IS_ZERO)
    tiff('grey_alpha.tif', [np.dstack([grey, fading]).tobytes()], 8, 2, 1, more=[(338, SHORT, [2])])
    unused = np.dstack([rgb, np.zeros_like(grey)])
    tiff('fourth_channel_unused.tif', [unused.tobytes()], 8, 4, RGB, more=[(338, SHORT, [0])])
    dimmed = (rgb * (fading[..., None] / 255)).round().astype('uint8')
    dimmed = np.dstack([dimmed, fading]).tobytes()
    tiff('premultiplied.tif', [dimmed], 8, 4, RGB, more=[(338, SHORT, [1])])

    photo.convert('LAB').save(OUT / 'lab.tif')
    photo.save(OUT / 'lzma.tif', compression='lzma')
    photo.save(OUT / 'zstd.tif', compression='zstd')
    photo.convert('F').save(OUT / 'float.tif')

    with TiffImagePlugin.AppendingTiffWriter(str(OUT / 'preview_first.tif'), True) as writer:
        photo.resize((80, 60)).save(writer, format='TIFF', tiffinfo={254: 1})
        writer.newFrame()
        photo.save(writer, format='TIFF')
        writer.newFrame()
    photo.save(OUT / 'endless.tif')
    endless = bytearray((OUT / 'endless.tif').read_bytes())
    start = struct.unpack('<I', endless[4:8])[0]
    entries = struct.unpack('<H', endless[start : start + 2])[0]
    link = start + 2 + 12 * entries
    endless[link : link + 4] = endless[4:8]  # the next page is this page
    (OUT / 'endless.tif').write_bytes(endless)


def png_chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def exif(orientation=1, dots=None, unit=2):
    """An EXIF block with an orientation and, if given, a print resolution."""
    fields = [(0x0112, SHORT, struct.pack('>HH', orientation, 0))]
    values = b''
    if dots:
        at = 8 + 2 + 4 * 12 + 4
        fields += [
            (0x011A, RATIONAL, struct.pack('>I', at)),
            (0x011B, RATIONAL, struct.pack('>I', at + 8)),
            (0x0128, SHORT, struct.pack('>HH', unit, 0)),
        ]
        values = struct.pack('>IIII', *dots, *dots)
    entries = b''.join(struct.pack('>HHI', number, kind, 1) + data for number, kind, data in fields)
    return b'MM\0*' + struct.pack('>IH', 8, len(fields)) + entries + bytes(4) + values


# What has to be done with the upright picture to get the stored one, for every orientation.
T = Image.Transpose
STORED = {
    2: T.FLIP_LEFT_RIGHT,
    3: T.ROTATE_180,
    4: T.FLIP_TOP_BOTTOM,
    5: T.TRANSPOSE,
    6: T.ROTATE_90,
    7: T.TRANSVERSE,
    8: T.ROTATE_270,
}


def turned_png_files(photo):
    for orientation, change in STORED.items():
        file = OUT / f'turned{orientation}.png'
        photo.transpose(change).save(file)
        data = file.read_bytes()
        end_of_header = 8 + 25
        chunk = png_chunk(b'eXIf', exif(orientation))
        file.write_bytes(data[:end_of_header] + chunk + data[end_of_header:])


def resolutions(photo):
    """JPEG files whose print resolution stands in the EXIF block only, as many scanner programs write them."""
    photo.save(OUT / 'plain.jpg', quality=90)
    data = (OUT / 'plain.jpg').read_bytes()
    after_jfif = 4 + struct.unpack('>H', data[4:6])[0]
    for name, dots, unit in (
        ('dpi_in_exif.jpg', (300, 1), 2),
        ('dpcm_in_exif.jpg', (11811, 100), 3),
    ):
        block = b'Exif\0\0' + exif(1, dots, unit)
        segment = b'\xff\xe1' + struct.pack('>H', len(block) + 2) + block
        (OUT / name).write_bytes(data[:2] + segment + data[after_jfif:])


def damaged(photo):
    photo.save(OUT / 'whole.png')
    for ending, options in {
        'png': {},
        'webp': {'quality': 90},
        'gif': {},
        'bmp': {},
        'tif': {},
    }.items():
        file = OUT / f'half.{ending}'
        photo.save(file, **options)
        data = file.read_bytes()
        file.write_bytes(data[: len(data) // 2])
    data = bytearray((OUT / 'whole.png').read_bytes())
    (OUT / 'only_start.png').write_bytes(data[:8])
    middle = len(data) // 2
    data[middle : middle + 40] = bytes(40)
    (OUT / 'overwritten.png').write_bytes(data)


def wrong_endings(photo):
    photo.save(OUT / 'png_inside.jpg', format='PNG')
    photo.save(OUT / 'from_a_browser.jfif', format='JPEG', quality=90)


def sizes_in_a_pdf():
    shape = '<rect width="{0}" height="{1}" fill="#08c"/>'
    for name, width, height in (('drawing', 300, 225), ('tall', 100, 4000)):
        head = f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}">'
        (OUT / f'{name}.svg').write_text(head + shape.format(width, height) + '</svg>')
    Image.new('RGB', (1, 1), (0, 128, 200)).save(OUT / 'one_pixel.png')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    photo = picture()
    photo.save(OUT / 'quarters.png')
    tiff_kinds(photo)
    turned_png_files(photo)
    resolutions(photo)
    damaged(photo)
    wrong_endings(photo)
    sizes_in_a_pdf()


main()
