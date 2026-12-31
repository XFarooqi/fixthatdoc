"""
Compares what the editors showed with what they saved, as MuPDF draws it. Usage: screen.py <samples> <results> <name>:<pages>…

The browser checks leave <name>-<page>.png, the place of the page in it, and <name>.pdf.
"""

import json
import sys
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image, ImageFilter

FOLDER = Path(sys.argv[2])
EDGE = 6  # pixels at the border of the page, where the shadow of the preview begins
REACH = 2  # pixels between the two pictures of a line
MOST_LOST = 0.012  # of all ink
MOST_COLOUR = 3.2  # of 255, on average, when both pictures are blurred
SHIFT = 5  # pixels, about 5 points


def ink(picture, darkest_paper):
    return np.asarray(picture.convert('L')) < darkest_paper


def grown(marks):
    size = 2 * REACH + 1
    picture = Image.fromarray(marks.astype('uint8') * 255)
    return np.asarray(picture.filter(ImageFilter.MaxFilter(size))) > 0


def lost_share(one, other):
    """
    The share of ink that has nothing close to it in the other picture, whichever is worse. Thin lines are paler in some
    programs, so a trace is enough there.
    """
    inside = (slice(EDGE, -EDGE), slice(EDGE, -EDGE))
    alone = [
        (ink(first, 215) & ~grown(ink(second, 245)))[inside].sum()
        for first, second in ((one, other), (other, one))
    ]
    return max(alone) / max(1, ink(one, 215).sum())


def colour_difference(one, other):
    first, second = (
        np.asarray(picture.filter(ImageFilter.GaussianBlur(4))).astype(int)
        for picture in (one, other)
    )
    return np.abs(first - second).mean(axis=(0, 1)).max()


def saved_page(name, number, size):
    page = pymupdf.open(FOLDER / f'{name}.pdf')[number - 1]
    scale = pymupdf.Matrix(size[0] / page.rect.width, size[1] / page.rect.height)
    drawn = page.get_pixmap(matrix=scale, alpha=False)
    return Image.frombytes('RGB', (drawn.width, drawn.height), drawn.samples).resize(size)


def compare(name, number):
    """What is wrong with a page, as sentences."""
    path = FOLDER / f'{name}-{number}.png'
    screen = Image.open(path).convert('RGB')
    place = json.loads(Path(f'{path}.json').read_text())
    screen = screen.resize(screen.size, Image.BICUBIC, box=place)
    saved = saved_page(name, number, screen.size)
    share, colour = lost_share(screen, saved), colour_difference(screen, saved)
    problems = []
    if share > MOST_LOST:
        problems.append(f'{share:.1%} of the ink is only in one of the two')
    if colour > MOST_COLOUR:
        problems.append(f'the colours differ by {colour:.1f}')
    # Without this, a comparison that sees nothing at all would pass.
    shifted = Image.new('RGB', screen.size, 'white')
    shifted.paste(screen, (SHIFT, SHIFT))
    if lost_share(shifted, saved) <= MOST_LOST:
        problems.append('a picture that is not in its place is not noticed')
    return problems


failed = 0
pages = [
    (name, number)
    for name, count in (entry.split(':') for entry in sys.argv[3:])
    for number in range(1, int(count) + 1)
]
for name, number in pages:
    try:
        problems = compare(name, number)
    except FileNotFoundError as error:
        problems = [f'{error.filename} is missing']
    if problems:
        failed += 1
        print(f'FAIL  {name}, page {number}: {"; ".join(problems)}')
print(f'{len(pages)} pages compared, {failed} failed')
sys.exit(bool(failed) or not pages)
