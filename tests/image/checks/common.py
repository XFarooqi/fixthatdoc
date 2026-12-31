"""What the checks of the picture tools share. See tests/lib/results.py for how they are run."""

import io
import sys
from pathlib import Path

import numpy as np
import pillow_heif
from PIL import Image, ImageOps, ImageSequence

sys.path.insert(0, str(Path(__file__).parents[2] / 'lib'))
from results import SAMPLES, check, run_checks  # noqa: F401

pillow_heif.register_heif_opener()

DATE = '2026:01:02 03:04:05'
TIMES = [80, 120, 200, 80, 80, 300]  # milliseconds of the frames in the sample animations


def upright(file, mode='RGB'):
    """The picture as every program should show it."""
    with Image.open(file) as image:
        return ImageOps.exif_transpose(image).convert(mode)


def sample(name, mode='RGB'):
    return upright(SAMPLES / name, mode)


def numbers(image):
    return np.asarray(image, dtype=float)


def assert_same(got, wanted, tolerance=0):
    """tolerance: how far a colour value may be off, 0 to 255."""
    assert got.size == wanted.size, f'{got.size} instead of {wanted.size} pixels'
    difference = np.abs(numbers(got) - numbers(wanted)).max()
    assert difference <= tolerance, f'colours are off by up to {difference:.0f}'


def assert_near(got, wanted, tolerance):
    """Like assert_same for pictures that were saved with some loss: compares the average."""
    assert got.size == wanted.size, f'{got.size} instead of {wanted.size} pixels'
    difference = np.abs(numbers(got) - numbers(wanted)).mean()
    assert difference <= tolerance, f'colours are off by {difference:.1f} on average'


def size_of(file):
    with Image.open(file) as image:
        return image.size


def dpi_of(file):
    with Image.open(file) as image:
        return round(float(image.info.get('dpi', (0, 0))[0]))


def pages_of(file):
    with Image.open(file) as image:
        return [page.copy() for page in ImageSequence.Iterator(image)]


def frames_of(file):
    """[(picture, milliseconds)] of an animation."""
    with Image.open(file) as image:
        frames = ImageSequence.Iterator(image)
        return [(frame.convert('RGBA').copy(), frame.info.get('duration')) for frame in frames]


def assert_moving(file, size, times=TIMES):
    frames = frames_of(file)
    assert frames[0][0].size == size, f'{frames[0][0].size} instead of {size} pixels'
    found = [round(duration) for _, duration in frames]
    assert found == times, f'the frames are shown for {found} ms'


def assert_no_words(file, *words):
    """Looks for them in the bytes, because other programs may find what Pillow does not know."""
    data = file.read_bytes()
    for word in words:
        assert word.encode() not in data, f'"{word}" is still inside'


def preview_in(file):
    """The small JPG inside of a JPG, or None."""
    data = file.read_bytes()
    start = data.find(b'\xff\xd8\xff', 2)
    return Image.open(io.BytesIO(data[start:])) if start > 0 else None


def assert_no_place(file):
    assert_no_words(file, 'GPSL', 'Testville')
    with Image.open(file) as image:
        assert not image.getexif().get_ifd(0x8825), 'the GPS block is still inside'
    preview = file.suffix == '.jpg' and preview_in(file)
    assert not preview or not preview.getexif().get_ifd(0x8825), (
        'the hidden preview tells the place'
    )


def assert_no_details(file):
    assert_no_place(file)
    assert file.suffix != '.jpg' or not preview_in(file), 'the hidden preview is still inside'
    assert_no_words(file, 'A Person', 'TestCam', 'Model X', DATE)


def assert_dated(file):
    with Image.open(file) as image:
        exif = image.getexif()
        assert exif.get_ifd(0x8769).get(0x9003) == DATE, 'the date is gone'
        assert exif.get(0x0112, 1) == 1, 'the picture is upright, but its tag would turn it'


def on_white(image):
    image = image.convert('RGBA')
    return Image.alpha_composite(Image.new('RGBA', image.size, 'white'), image).convert('RGB')
