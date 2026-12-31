"""Downloads the fonts and the language data of the document engine and reduces the fonts.

    python3 -m venv data/venv
    data/venv/bin/pip install -r scripts/requirements.txt
    data/venv/bin/python scripts/make_data.py

The addresses name fixed versions and every download is checked against its checksum, so the result
is the same on every computer. It goes to data/fonts and data/tess.
"""

import hashlib
import urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

DATA = Path(__file__).resolve().parent.parent / 'data'
FONT_SOURCE = (
    'https://raw.githubusercontent.com/google/fonts/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/'
)
LANGUAGE_SOURCE = 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/'

LATIN_GREEK_CYRILLIC = (
    'U+0020-024F,U+0250-02AF,U+02B0-02FF,U+0300-036F,U+0370-03FF,U+0400-052F,U+1E00-1EFF,'
    'U+2000-206F,U+2070-209F,U+20A0-20CF,U+2100-214F,U+2150-218F,U+2190-21FF,U+2200-22FF,'
    'U+2300-23FF,U+25A0-25FF,U+2C60-2C7F,U+A720-A7FF,U+FB00-FB06,U+FFFD'
)
ARABIC = (
    'U+0020-007E,U+00A0-00FF,U+0600-06FF,U+0750-077F,U+08A0-08FF,U+2000-206F,U+20AA-20AC,'
    'U+FB50-FDFF,U+FE70-FEFC,U+25CC'
)
SYMBOLS = (
    'U+2022,U+203C,U+2049,U+2190-21FF,U+2300-23FF,U+2460-24FF,U+25A0-25FF,U+2600-26FF,'
    'U+2700-27BF,U+2B00-2BFF,U+1F5F8-1F5FA'
)

# Name of the reduced font, characters it keeps, where it comes from, SHA-256 of the original.
FONTS = [
    ('Arimo-VF', LATIN_GREEK_CYRILLIC, 'arimo/Arimo%5Bwght%5D.ttf',
     'e43898b143ec826ac8cb4034816458a7047fbe0836558de2a1f8c6223ae3e0ca'),
    ('Arimo-Italic-VF', LATIN_GREEK_CYRILLIC, 'arimo/Arimo-Italic%5Bwght%5D.ttf',
     'a80fc54fd0233c1dfe298577c4d00f5ae81d5bb83510975e473c47e699b7f4ed'),
    ('Carlito-Regular', LATIN_GREEK_CYRILLIC, 'carlito/Carlito-Regular.ttf',
     'f6418f708baede9789daef5d458c0f53d2a888af9820e8062934e504fedc6595'),
    ('Carlito-Bold', LATIN_GREEK_CYRILLIC, 'carlito/Carlito-Bold.ttf',
     'bb5d20f79b82599ec72983597437373a80f2d2085fa91fc144fd74e876a594db'),
    ('Carlito-Italic', LATIN_GREEK_CYRILLIC, 'carlito/Carlito-Italic.ttf',
     '0b019225e58d702bfedcbd35c21696769f8ee115cb6343f84c2f240312450d1c'),
    ('Carlito-BoldItalic', LATIN_GREEK_CYRILLIC, 'carlito/Carlito-BoldItalic.ttf',
     'b32928186c119599e03ca6a1ffc680fdcb7fac95772f4b95d989cf6cd3861517'),
    ('Tinos-Regular', LATIN_GREEK_CYRILLIC, 'tinos/Tinos-Regular.ttf',
     '60a0e8ef0c04dd5dd69ffe91025fa2ae5836cbd35600a82ba031977557e2cb61'),
    ('Tinos-Bold', LATIN_GREEK_CYRILLIC, 'tinos/Tinos-Bold.ttf',
     '393269dbab8899f938db19783eca5eac92eb431f7ae0ab45b8349ca895f1a06b'),
    ('Tinos-Italic', LATIN_GREEK_CYRILLIC, 'tinos/Tinos-Italic.ttf',
     '5942266ed398b155d7dc23e36833e7ec6be988f2439bdbeb8ef1bede808eaa91'),
    ('Tinos-BoldItalic', LATIN_GREEK_CYRILLIC, 'tinos/Tinos-BoldItalic.ttf',
     'a5de79f0fe863ea0954757acb3d47b3ccd0a930ce3dd5b97230cd3866790a06e'),
    ('Cousine-Regular', LATIN_GREEK_CYRILLIC, 'cousine/Cousine-Regular.ttf',
     '1da22250675fc4c42fcf3a9736c44bc0570516105331443b663fd5cfbd1412fe'),
    ('Cousine-Bold', LATIN_GREEK_CYRILLIC, 'cousine/Cousine-Bold.ttf',
     '17c8a7245156d2253531c9e529474937b09d9f641c5ae7695c5e33f22822eef4'),
    ('NotoNaskhArabic', ARABIC, 'notonaskharabic/NotoNaskhArabic%5Bwght%5D.ttf',
     '67b5a525a661b607971fbd3f96a81b89d3a768e74534fca84f18ac97e6fab72f'),
    ('NotoNastaliqUrdu', ARABIC, 'notonastaliqurdu/NotoNastaliqUrdu%5Bwght%5D.ttf',
     '98a4787f34eb6fde57fb9a1121a8f216301196ab0da98ea110cad581be8abbcd'),
    ('Symbols', SYMBOLS, 'notosanssymbols2/NotoSansSymbols2-Regular.ttf',
     '7d5fb73b7ca67a6798101741f5d280a3d016a56a197afcd4199dbb57b4b82a21'),
]  # fmt: skip

LANGUAGES = {
    'eng': '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
    'ara': 'e3206d3dc87fd50c24a0fb9f01838615911d25168f4e64415244b67d2bb3e729',
    'urd': '62e8250ce2a994106e313a82e26a516a39e2cf159d0ce3c5b5008387fd0d555f',
}


def download(url, path, checksum):
    """Saves a file, unless it is there already. Stops when it is not the expected one."""
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=60) as answer:
            path.write_bytes(answer.read())
    found = hashlib.sha256(path.read_bytes()).hexdigest()
    if found != checksum:
        raise SystemExit(f'{path} is not the expected file: {found}. Delete it and try again.')


def reduce(name, characters):
    """Drops rare scripts and the hints for old screens. Keeps everything that shapes text."""
    path = DATA / 'fonts' / f'{name}.ttf'
    subset.main(
        [
            str(DATA / 'originals' / f'{name}.ttf'),
            f'--unicodes={characters}',
            '--layout-features=*',
            '--no-hinting',
            '--desubroutinize',
            '--drop-tables+=DSIG,FFTM,meta',
            '--name-IDs=0,1,2,3,4,5,6,13,14',
            f'--output-file={path}',
        ]
    )
    if name.startswith('Carlito'):
        rename(path)
    return f'{name}: {path.stat().st_size} bytes'


def rename(path):
    """The licence of Carlito reserves its name, so a changed copy needs another one."""
    font = TTFont(path, recalcTimestamp=False)
    for record in font['name'].names:
        if record.nameID in (1, 3, 4, 6):  # family, unique name, full name, PostScript name
            record.string = record.toUnicode().replace('Carlito', 'DocSans')
    font.save(path)


def main():
    (DATA / 'fonts').mkdir(parents=True, exist_ok=True)
    jobs = [
        (FONT_SOURCE + source, DATA / 'originals' / f'{name}.ttf', checksum)
        for name, _, source, checksum in FONTS
    ] + [
        (f'{LANGUAGE_SOURCE}{code}.traineddata', DATA / 'tess' / f'{code}.traineddata', checksum)
        for code, checksum in LANGUAGES.items()
    ]
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(lambda job: download(*job), jobs))
    with ProcessPoolExecutor() as pool:
        for line in pool.map(reduce, *zip(*[(name, keep) for name, keep, _, _ in FONTS])):
            print(line)


if __name__ == '__main__':
    main()
