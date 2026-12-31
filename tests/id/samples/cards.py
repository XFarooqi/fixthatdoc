"""Makes the pictures for the ID and photo tools. Their shapes are known exactly, so a wrong size or a wrong crop shows.
Everything is invented.

    python -I cards.py <samples folder>
"""

import math
import sys
from pathlib import Path

import numpy as np
import pillow_heif
from PIL import Image, ImageDraw, ImageFont

pillow_heif.register_heif_opener()
OUT = Path(sys.argv[1])
CARD_SIZE = (1712, 1080)
CORNERS = [
    (220, 0, 0),
    (0, 160, 0),
    (0, 0, 220),
    (240, 200, 0),
]  # top left, top right, bottom left, bottom right
CORNER_SIZE = 60


def card(size, text, tint):
    """A card with fine lines, a text in the middle and another colour in each corner."""
    width, height = size
    image = Image.new('RGB', size, tint)
    draw = ImageDraw.Draw(image)
    for x in range(0, width, 50):
        draw.line([(x, 0), (x, height)], fill=tuple(int(part * 0.9) for part in tint))
    right, bottom = width - CORNER_SIZE, height - CORNER_SIZE
    places = [(0, 0), (right, 0), (0, bottom), (right, bottom)]
    for (x, y), color in zip(places, CORNERS, strict=True):
        draw.rectangle([x, y, x + CORNER_SIZE - 1, y + CORNER_SIZE - 1], fill=color)
    font = ImageFont.load_default(height // 6)
    draw.text((width // 2, height // 2), text, font=font, fill=(20, 20, 20), anchor='mm')
    return image


def phone_details():
    """What a phone writes into a photo that it stores sideways."""
    details = Image.Exif()
    details[0x0112] = 6
    details[0x010F] = 'TestPhone'
    place = details.get_ifd(0x8825)
    place[1], place[2] = 'N', (31.0, 30.0, 15.5)
    place[3], place[4] = 'E', (74.0, 20.0, 10.5)
    return details


def portrait():
    """A person in front of an even blue wall. A red dot marks the middle of the face."""
    width, height = 1800, 2400
    down = np.linspace(0, 1, height)[:, None]
    wall = np.dstack([np.tile(base + 12 * down, (1, width)) for base in (120, 160, 205)])
    image = Image.fromarray(wall.astype('uint8'))
    draw = ImageDraw.Draw(image)
    draw.ellipse([400, 1500, 1400, 3000], fill=(60, 60, 70))
    draw.ellipse([600, 500, 1200, 1400], fill=(214, 170, 140))
    draw.ellipse([870, 920, 930, 980], fill=(255, 0, 0))
    return image


def signature():
    """Blue ink on paper that the lamp lights unevenly."""
    width, height = 1600, 900
    y, x = np.mgrid[0:height, 0:width]
    light = 235 - 60 * (x / width) - 25 * (y / height)
    grain = np.random.default_rng(1).normal(0, 3, (height, width, 1))
    paper = np.dstack([light, light - 3, light - 10]) + grain
    image = Image.fromarray(paper.clip(0, 255).astype('uint8'))
    line = [(300 + t * 10, 450 + 150 * math.sin(t / 7) * math.cos(t / 19)) for t in range(100)]
    ImageDraw.Draw(image).line(line, fill=(25, 40, 130), width=9, joint='curve')
    return image


front = card(CARD_SIZE, 'FRONT 12345', (205, 225, 210))
front.save(OUT / 'front.jpg', quality=92, subsampling=0)
front.save(OUT / 'front.png')
front.save(OUT / 'front.webp', quality=90)
front.save(OUT / 'front.heic', quality=90)
front.convert('CMYK').save(OUT / 'cmyk.jpg', quality=92)
front.convert('L').save(OUT / 'grey.jpg', quality=90)
front.rotate(90, expand=True).save(OUT / 'sideways.jpg', quality=92, exif=phone_details())
card(CARD_SIZE, 'BACK 67890', (225, 215, 205)).save(OUT / 'back.jpg', quality=92)

fading = front.convert('RGBA')
fading.putalpha(Image.linear_gradient('L').rotate(90).resize(CARD_SIZE))
fading.save(OUT / 'fading.png')
Image.new('RGB', (900, 1200), (200, 220, 240)).save(OUT / 'upright.png')
pages = [card((800, 1100), f'PAGE {number}', (240, 240, 230)) for number in (1, 2, 3)]
pages[0].save(OUT / 'pages.tif', save_all=True, append_images=pages[1:], dpi=(200, 200))

portrait().save(OUT / 'portrait.jpg', quality=93)
signature().save(OUT / 'signature.jpg', quality=92)
Image.new('RGB', (600, 400), (240, 240, 238)).save(OUT / 'blank.jpg')
Image.new('RGB', (300, 190), (180, 200, 190)).save(OUT / 'tiny.jpg')
