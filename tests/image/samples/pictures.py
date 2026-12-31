"""Makes the ordinary pictures for the tests: photos, logos, screenshots, scans and animations, in all formats.
Everything is invented. The photos carry the place, the date and the camera that a phone would write into them.

    python -I pictures.py <samples folder>
"""

import io
import struct
import sys
from pathlib import Path

import numpy as np
import pillow_heif
from PIL import Image, ImageCms, ImageDraw
from PIL.PngImagePlugin import PngInfo

pillow_heif.register_heif_opener()
OUT = Path(sys.argv[1])
RANDOM = np.random.default_rng(7)
T = Image.Transpose

DATE = '2026:01:02 03:04:05'
TIMES = [80, 120, 200, 80, 80, 300]  # milliseconds of the frames of an animation
DISPLAY_SIZE = (240, 160)


def photo(width, height):
    """Something like a landscape: large soft shapes with finer and finer detail. A shift of a few pixels shows."""
    layers = np.zeros((height, width, 3))
    for cells, strength in ((3, 90), (12, 50), (60, 30), (240, 12)):
        rows = max(2, cells * height // width)
        patches = RANDOM.uniform(-1, 1, (rows, cells, 3)) * strength
        for channel in range(3):
            layer = Image.fromarray(patches[..., channel].astype('float32'))
            layers[..., channel] += np.asarray(layer.resize((width, height), Image.BICUBIC))
    sky = np.linspace(170, 90, height)[:, None, None]
    return Image.fromarray((layers + sky).clip(0, 255).astype('uint8'))


def logo():
    """Round shapes with soft edges, one of them half transparent."""
    large = Image.new('RGBA', (2400, 1200))
    pen = ImageDraw.Draw(large)
    pen.ellipse((80, 80, 1120, 1120), fill=(220, 38, 38, 255))
    pen.ellipse((1300, 240, 2300, 1040), fill=(37, 99, 235, 128))
    return large.resize((600, 300), Image.LANCZOS)


def screenshot():
    image = Image.new('RGB', (1440, 900), (245, 246, 250))
    pen = ImageDraw.Draw(image)
    pen.rectangle((0, 0, 1440, 64), fill=(30, 41, 59))
    for number in range(24):
        color = [(37, 99, 235), (22, 163, 74), (234, 88, 12)][number % 3]
        left = 60 + number * 56
        pen.rectangle((left, 820 - number * 47 % 360, left + 40, 820), fill=color)
        pen.text((left, 840), f'Item {number}', fill=(90, 98, 112))
    return image


def portrait():
    """A person made of simple shapes before a wall, and where the person is."""
    truth = Image.new('L', (1800, 2320))
    pen = ImageDraw.Draw(truth)
    pen.ellipse((540, 360, 1260, 1320), fill=255)
    pen.rounded_rectangle((240, 1500, 1560, 2700), 300, fill=255)
    pen.rectangle((740, 1200, 1060, 1600), fill=255)
    truth = truth.resize((900, 1160), Image.LANCZOS)
    y, x = np.mgrid[0:1160, 0:900]
    person = np.where(y[..., None] > 740, (40, 55, 90), (205, 160, 130))
    wall = np.dstack([150 + x / 30, 185 + x / 45, 225 + y / 116])
    share = np.asarray(truth)[..., None] / 255
    noise = RANDOM.normal(0, 3, (1160, 900, 1))
    image = person * share + wall * (1 - share) + noise
    return Image.fromarray(image.clip(0, 255).astype('uint8')), truth


def signature():
    """Blue ink on paper that lies half in the shade."""
    _y, x = np.mgrid[0:300, 0:900]
    paper = np.dstack([232 - x / 15, 228 - x / 15, 215 - x / 14]) + RANDOM.normal(
        0, 3, (300, 900, 1)
    )
    image = Image.fromarray(paper.clip(0, 255).astype('uint8'))
    points = [
        (60 + step * 7.6, 150 + 90 * np.sin(step / 3) * np.cos(step / 14)) for step in range(103)
    ]
    ImageDraw.Draw(image).line(points, fill=(24, 32, 96), width=5)
    return image


# ---------- what photos say about their owner


def details(orientation=1, place=True, preview=None):
    """An EXIF block with camera and date, and as wished with a place and a small preview."""
    exif = Image.Exif()
    exif[0x010F] = 'TestCam'
    exif[0x0110] = 'Model X'
    exif[0x0112] = orientation
    exif.get_ifd(0x8769)[0x9003] = DATE
    if place:
        exif.get_ifd(0x8825).update({1: 'N', 2: (10.0, 30.0, 0.0), 3: 'E', 4: (20.0, 15.0, 0.0)})
    block = exif.tobytes()
    if not preview:
        return block
    start = block.index(b'II') if b'II' in block[:8] else block.index(b'MM')
    head, tiff = block[:start], bytearray(block[start:])
    order = '<' if tiff[:2] == b'II' else '>'
    first = struct.unpack(order + 'I', tiff[4:8])[0]
    count = struct.unpack(order + 'H', tiff[first : first + 2])[0]
    link = first + 2 + 12 * count
    tiff += bytes(len(tiff) % 2)
    second = len(tiff)
    tiff[link : link + 4] = struct.pack(order + 'I', second)
    tiff += struct.pack(order + 'H', 2)
    tiff += struct.pack(order + 'HHII', 0x0201, 4, 1, second + 30)
    tiff += struct.pack(order + 'HHII', 0x0202, 4, 1, len(preview)) + bytes(4)
    return head + bytes(tiff) + preview


XMP = (
    b'<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">'
    b'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" '
    b'xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" '
    b'exif:GPSLatitude="10,30.0N" exif:GPSLongitude="20,15.0E" photoshop:City="Testville">'
    b'<exif:GPSAltitude>12/1</exif:GPSAltitude></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
)


def jpeg(image, **options):
    buffer = io.BytesIO()
    image.save(buffer, 'JPEG', **{'quality': 90, **options})
    return buffer.getvalue()


def segment(marker, data):
    return bytes([0xFF, marker]) + struct.pack('>H', len(data) + 2) + data


def city():
    """The place once more, in the way of news agencies (IPTC)."""
    name = b'Testville'
    record = b'\x1c\x02\x5a' + struct.pack('>H', len(name)) + name
    return b'Photoshop 3.0\0' + b'8BIM\x04\x04\0\0' + struct.pack('>I', len(record)) + record


def photos_with_details(upright):
    small = jpeg(upright.resize((160, 120)), exif=details())
    data = jpeg(upright.transpose(T.ROTATE_90))
    exif = segment(0xE1, details(orientation=6, preview=small))
    xmp = segment(0xE1, b'http://ns.adobe.com/xap/1.0/\0' + XMP)
    (OUT / 'gps.jpg').write_bytes(data[:2] + exif + xmp + segment(0xED, city()) + data[2:])
    upright.save(OUT / 'dated.jpg', quality=90, exif=details(place=False))
    upright.save(OUT / 'gps.webp', quality=85, exif=details(), xmp=XMP)
    upright.save(OUT / 'gps.heic', quality=85, exif=details(), xmp=XMP)
    upright.save(
        OUT / 'gps.tif', exif=details()
    )  # libtiff, for smaller files, cannot write the details
    texts = PngInfo()
    texts.add_itxt('XML:com.adobe.xmp', XMP.decode())
    texts.add_text('Author', 'A Person')
    upright.save(OUT / 'gps.png', exif=details(), pnginfo=texts, dpi=(200, 200))


# ---------- other files


def animations():
    def frame(number, background):
        image = Image.new('RGBA', DISPLAY_SIZE, background)
        pen = ImageDraw.Draw(image)
        pen.rectangle((10, 10, 60, 40), fill=(30, 90, 200))
        pen.ellipse((20 + number * 30, 60, 80 + number * 30, 120), fill=(220, 40, 40))
        return image

    first, *more = [frame(number, 'white').convert('RGB') for number in range(6)]
    first.save(OUT / 'ball.gif', save_all=True, append_images=more, duration=TIMES, loop=0)
    first, *more = [frame(number, (0, 0, 0, 0)) for number in range(6)]
    options = {'save_all': True, 'append_images': more, 'duration': TIMES}
    first.save(OUT / 'clear.gif', **options, loop=3, disposal=2)
    first.save(OUT / 'moving.webp', **options, loop=0, lossless=True)
    first.save(OUT / 'moving.png', **options, loop=0)


def drawings():
    (OUT / 'small.svg').write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><rect width="400" height="200" '
        'fill="#fff"/><circle cx="100" cy="100" r="80" fill="#e11d48"/></svg>'
    )
    (OUT / 'edited.svg').write_text(
        '<?xml version="1.0"?>\n<!-- made by A Person in Testville -->\n<svg xmlns="http://www.w3.org/2000/svg" '
        'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" '
        'xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="300" height="200" '
        'viewBox="0 0 300 200" sodipodi:docname="/home/A Person/secret.svg"><metadata>A Person</metadata>'
        '<sodipodi:namedview inkscape:cx="1"/><rect width="300" height="200" fill="#ffd400"/>'
        '<path inkscape:label="A Person" d="M20 20L280 20L150 180Z" fill="#0a5"/></svg>'
    )


def small_pictures(small):
    small.save(OUT / 'small.png')
    small.save(OUT / 'small.webp', quality=88)
    small.save(OUT / 'small.bmp')
    small.save(OUT / 'small.gif')
    small.save(OUT / 'small.avif', quality=85)
    small.save(OUT / 'small.heic', quality=85)
    small.save(OUT / 'small.tif', compression='tiff_lzw', dpi=(300, 300))
    small.resize((256, 256)).save(OUT / 'small.ico', sizes=[(16, 16), (32, 32), (256, 256)])
    small.convert('CMYK').save(OUT / 'cmyk.jpg', quality=90)
    pages = [small.transpose(T.ROTATE_90), small.convert('L')]
    small.save(OUT / 'pages.tif', save_all=True, append_images=pages, compression='tiff_lzw')
    fine = np.linspace(20000, 45000, 1024 * 256).reshape(256, 1024).astype('uint16')
    Image.fromarray(fine).save(OUT / 'grey16.png')


def damaged(whole):
    (OUT / 'broken.jpg').write_bytes(whole[:300])
    (OUT / 'cut.jpg').write_bytes(whole[: len(whole) // 2])
    (OUT / 'text.jpg').write_bytes(b'This is not a picture at all.')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    large = photo(1600, 900)
    large.save(OUT / 'photo.jpg', quality=92)
    large.save(OUT / 'progressive.jpg', quality=88, progressive=True)
    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
    large.save(OUT / 'profile.jpg', quality=90, icc_profile=profile)
    large.resize((1201, 803)).save(OUT / 'odd.jpg', quality=88)
    large.resize((8064, 6048)).save(OUT / 'megapixels48.jpg', quality=80)
    damaged((OUT / 'photo.jpg').read_bytes())
    small_pictures(large.resize((800, 450), Image.LANCZOS))
    photos_with_details(large.crop((0, 0, 1200, 900)).resize((800, 600), Image.LANCZOS))
    logo().save(OUT / 'logo.png')
    screenshot().save(OUT / 'screen.png')
    person, truth = portrait()
    person.save(OUT / 'portrait.jpg', quality=92)
    truth.save(OUT / 'portrait_truth.png')
    signature().save(OUT / 'signature.jpg', quality=88)
    animations()
    drawings()


main()
