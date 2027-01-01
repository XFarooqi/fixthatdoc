"""
Checks what "Redact PDF" made of the cases in cases/redaction.mjs: the secret is nowhere in the file, and nothing
else has changed.
Usage: redaction.py <samples folder> <results folder> [words in the name of the case]
"""

import json
import sys
from pathlib import Path

import pikepdf

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    SAMPLES,
    boxes_of,
    boxes_that_are_not_black,
    check,
    draw,
    equal,
    has_text,
    is_gone,
    is_picture,
    looks_as_before,
    plain,
    rectangle,
    run_checks,
    text_of,
    traces,
)

NAME = ['Zubair', 'Qamar']
ACCOUNT = ['9988776655', '99887', '76655']
CARD = ['42101', '1234567']
SECOND_TO_LAST = [(2, 'second'), (3, 'third'), (4, 'fourth')]  # the pages of circle.pdf


def content_of(page):
    """The drawing instructions and pictures of a page, as they are stored."""
    parts = page.Contents if isinstance(page.Contents, pikepdf.Array) else [page.Contents]
    pictures = page.Resources.get('/XObject', {})
    return (
        [part.read_bytes() for part in parts],
        {name: picture.read_raw_bytes() for name, picture in pictures.items()},
    )


def properties_of(pdf):
    """What the file says about itself. A redacted file says nothing, because nobody can tell what is in there."""
    return [*pdf.docinfo.keys(), *(['/Metadata'] if '/Metadata' in pdf.Root else [])]


def pages_that_changed(result, sample):
    """The numbers of the pages whose instructions or pictures are not the same bytes as before."""
    with pikepdf.open(SAMPLES / f'{sample}.pdf') as before, pikepdf.open(result.file) as after:
        equal(len(after.pages), len(before.pages), 'pages')
        return [
            number
            for number, (old, new) in enumerate(zip(before.pages, after.pages, strict=True), 1)
            if content_of(old.obj) != content_of(new.obj)
        ]


# ---------- searching


@check('a search finds the words on turned, moved and cropped pages')
def _(result):
    is_gone(result, NAME)
    has_text(result, *(['Name:', '4417 end', f'Keep this line {number}'] for number in range(1, 8)))
    with pikepdf.open(result.file) as pdf:
        equal(list(pdf.attachments), [], 'attached files')
        assert '/Thumb' not in pdf.pages[0].obj, 'the small preview of the page is still there'
        equal(properties_of(pdf), [], 'properties')
        with pdf.open_outline() as outline:
            assert 'Other' in [entry.title for entry in outline.root], 'a bookmark was lost'


@check('a search finds a number that is also written for reading aloud')
def _(result):
    is_gone(result, ACCOUNT)
    has_text(
        result,
        ['Account', 'of Sana Malik', 'plain line'],
        ['Account', 'of Sana Malik', 'second line'],
    )
    looks_as_before(result, 'spoken', boxes_of('spoken', 'number'))


def urdu(result, gone, *kept):
    """Poppler and MuPDF put the words of a mixed line in different orders, so the words are looked up one by one."""
    is_gone(result, gone)
    for program in ('poppler', 'mupdf'):
        text = text_of(result.file, program)[0]
        for word in kept:
            assert plain(word) in text, f'{program}: "{word}" was lost: "{text}"'


@check('a search finds a name in Urdu, also in a mixed line')
def _(result):
    urdu(result, ['محمد', 'احمد', 'خان'], 'ولد', 'پاکستان', 'Mixed', 'here', 'Sana Malik')


@check('a search finds a number in an Urdu line')
def _(result):
    urdu(result, ['42101', '1234567-1'], 'محمد', 'کراچی', 'کارڈ', 'Office', '0300')


@check('a search finds a number in a mixed line')
def _(result):
    urdu(result, ['0300'], 'محمد', 'کراچی', 'Mixed', 'here', '42101')


@check('a search finds a word in Urdu')
def _(result):
    urdu(result, ['پاکستان'], 'زندہ', 'محمد', 'کراچی', 'Office', 'here')


@check('a search finds words with joined letters')
def _(result):
    urdu(result, ['office file'], 'affidavit', 'first', 'floor', 'محمد')


@check('a search finds text however it is written')
def _(result):
    is_gone(result, NAME)
    kept = ['form in a form', 'text of a scan', 'hex and spaces', 'single letters']
    has_text(result, *kept, 'each letter placed', 'the boxes of a form')


@check('a search finds text in all parts of a page')
def _(result):
    is_gone(result, NAME)
    kept = ['Every page starts like this', 'Customer:']
    has_text(result, *([*kept, f'Page {number} keeps this line'] for number in range(1, 4)))


@check('a search finds text on layers that are switched off')
def _(result):
    is_gone(result, NAME)
    has_text_in_file = traces(result.file, ['Salary of', 'Room of'])
    assert len(has_text_in_file) >= 2, 'the rest of the text on a layer was lost'
    with pikepdf.open(result.file) as pdf:
        layers = pdf.Root.OCProperties
        equal([str(layer.Name) for layer in layers.OCGs], ['Shown', 'Switched off'], 'layers')
        equal([str(layer.Name) for layer in layers.D.OFF], ['Switched off'], 'hidden layers')


@check('a search finds words in all hidden places')
def _(result):
    is_gone(result, NAME)
    has_text(result, ['Customer', 'Terms of the branch'], 'Nothing special here')
    with pikepdf.open(result.file) as pdf:
        equal(properties_of(pdf), [], 'properties')
        assert 'Drawings' in [str(layer.Name) for layer in pdf.Root.OCProperties.OCGs]
        with pdf.open_outline() as outline:
            titles = [entry.title for entry in outline.root]
            below = [entry.title for parent in outline.root for entry in parent.children]
        assert 'Start' in titles and 'Signature' in titles + below, f'bookmarks: {titles} {below}'


@check('a search finds fields and notes')
def _(result):
    is_gone(result, ['Ahmed', 'Raza', 'Khan'])
    has_text(result, ['Form page one:', '42101-1234567-1'], ['Form page two', '42101-1234567-1'])


@check('a search finds a field on every page where it stands')
def _(result):
    is_gone(result, CARD)
    has_text(result, ['Ahmed Raza Khan', 'Note about'], 'Form page two')


@check('a search finds a comment that nobody sees')
def _(result):
    is_gone(result, ['COMMENTSECRET', '450000', 'Rehman', 'REPLYSECRET'])
    has_text(result, ['Salary of Mr Bilal is in this line', 'nothing here'])
    assert traces(result.file, ['linksecret']), 'the link was removed too'


@check('a search finds the address of a link')
def _(result):
    is_gone(result, ['linksecret', 'bank.example'])
    assert traces(result.file, ['COMMENTSECRET']), 'the comment was removed too'
    has_text(result, ['Salary of Mr Bilal is in this line', 'nothing here'])


@check('a search says which pages it cannot read')
def _(result):
    is_gone(result, NAME)
    texts = text_of(result.file)
    assert 'Normal text about' in texts[0] and 'stays text' in texts[0], texts[0]
    equal(texts[3], '', 'text of the scan')


@check('whole words only')
def _(result):
    is_gone(result, ['Speed'])
    has_text(result, ['Discount', 'limits apply to every quiet jogging party', 'Zubair Qamar'])


@check('older versions of a page do not stay in the file')
def _(result):
    is_gone(result, [*NAME, 'nobody', 'First version'])
    has_text(result, 'Second version for')


# ---------- boxes


@check('the rest of a page looks as before, whatever it is made of')
def _(result):
    is_gone(result, ['MARKME'])
    looks_as_before(result, 'looks', boxes_of('looks', 'words'))
    titles = json.loads((SAMPLES / 'looks.titles.json').read_text())
    for title, text in zip(titles, text_of(result.file), strict=True):
        assert title in text, f'the page "{title}" has no text any more'


@check('lines above and below a box stay')
def _(result):
    is_gone(result, [*NAME, 'Customer', *ACCOUNT])
    first, last = (
        'Discount Speed limits apply to every quiet jogging party',
        'Black pages beyond this point have to stay readable',
    )
    has_text(result, [first, last])
    looks_as_before(result, 'tight-lines', boxes_of('tight-lines', 'middle'))


@check('boxes hide text and pictures on turned, moved and cropped pages')
def _(result):
    is_gone(result, [*NAME, '4417'])
    has_text(result, *(f'Keep this line {number}' for number in range(1, 8)))
    looks_as_before(result, 'turned', boxes_of('turned', 'all'))


@check('pages without a box stay exactly as they were')
def _(result):
    equal(pages_that_changed(result, 'turned'), [1], 'pages that changed')
    texts = text_of(result.file)
    assert not any(word in texts[0] for word in NAME), texts[0]
    assert all(' '.join(NAME) in text for text in texts[1:]), 'text of other pages'
    with pikepdf.open(result.file) as pdf:
        equal(str(pdf.docinfo.get('/Title', '')).count('Zubair'), 0, 'name in the title')


@check('comments and links under a box go, with their windows and answers')
def _(result):
    is_gone(result, ['COMMENTSECRET', '450000', 'Rehman', 'REPLYSECRET', 'linksecret', 'Bilal'])
    has_text(result, 'nothing here')
    with pikepdf.open(result.file) as pdf:
        equal(len(pdf.pages[0].obj.get('/Annots', [])), 0, 'comments that are left')


@check('a field that also stands on another page stays there, and a note says so')
def _(result):
    texts = text_of(result.file)
    assert '42101' not in texts[0], 'the number is still on page 1'
    has_text(result, ['Form page one: Ahmed Raza Khan', 'Note about'], '42101-1234567-1')


@check('a picture that other pages use too stays there, and a note says so')
def _(result):
    looks_as_before(result, 'shared', boxes_of('shared', 'second picture'), tolerance=60)
    has_text(result, *(f'Letter {number}' for number in range(1, 4)))
    equal(pages_that_changed(result, 'shared'), [2], 'pages that changed')


@check('a letterhead that other pages use too stays there, and a note says so')
def _(result):
    looks_as_before(result, 'shared', boxes_of('shared', 'second telephone'))
    telephone = ['0300-1234567' in text for text in text_of(result.file)]
    equal(telephone, [True, False, True], 'pages with the telephone number')


@check('nothing is left in any kind of picture')
def _(result):
    boxes = boxes_of('pictures', 'secret lines')
    looks_as_before(result, 'pictures', boxes, tolerance=60)
    open_file = result.file.with_name('without-boxes.pdf')
    with pikepdf.open(result.file) as pdf:
        without = [number for number, page in enumerate(pdf.pages) if take_off(page)]
        pdf.save(open_file)
    assert len(without) >= 34, f'boxes could only be taken off on {len(without)} pages'
    for program in ('poppler', 'mupdf'):
        pages = draw(open_file, program, dpi=144)
        light = 0
        for box in boxes:
            page = pages[box['page']]
            inside = page[rectangle(box, page.shape, -3)].reshape(-1, 3)
            colours = {tuple(colour) for colour in inside // 16}
            light += int(inside.max() > 100)
            assert len(colours) <= 4, (
                f'page {box["page"] + 1}: {len(colours)} colours below the box'
            )
        # A stencil has nothing there now, so the frame behind it is seen, unless there still is a black box.
        assert light >= 4, f'{program}: only {light} boxes could be taken off'


def take_off(page):
    """Makes the black boxes of a page empty, to see what is below them. Returns whether there were any."""
    drawings = page.obj.Resources.get('/XObject', {})
    covers = [form for name, form in drawings.items() if name.startswith('/Dc')]
    for form in covers:
        form.write(b'')
    return bool(covers)


@check('a letter that is a drawing goes')
def _(result):
    looks_as_before(result, 'shapes', boxes_of('shapes', 'letter'))
    with pikepdf.open(result.file) as pdf:
        instructions = b' '.join(content_of(pdf.pages[0].obj)[0])
    assert b'690' not in instructions, 'the shape is still in the file'
    has_text(result, 'A letter that is a drawing', 'Row that stays')


@check('lines of a table stay')
def _(result):
    is_gone(result, NAME)
    looks_as_before(result, 'shapes', boxes_of('shapes', 'row'))
    has_text(result, 'A letter that is a drawing', 'Row that stays')


@check('a page that cannot be cut becomes a picture, and a note says so')
def _(result):
    with pikepdf.open(result.file) as pdf:
        equal([is_picture(page) for page in pdf.pages], [False, True, False, True], 'pictures')
    equal(pages_that_changed(result, 'fonts'), [2], 'pages that changed')
    looks_as_before(result, 'fonts', boxes_of('fonts', 'vertical'), pictures=[2])


@check('marked pages become pictures when the user wants the safest way')
def _(result):
    is_gone(result, [*NAME, '4417', 'Keep this line'])
    equal(text_of(result.file), [''] * 7, 'text')
    with pikepdf.open(result.file) as pdf:
        assert all(is_picture(page) for page in pdf.pages), 'a page is not a picture'
    equal(boxes_that_are_not_black(result.file, boxes_of('turned', 'all')), [], 'open boxes')


@check('hidden text beside a box on a scan stays, and a note says so')
def _(result):
    words = 'Account 9988776655'
    equal(text_of(result.file), [words, words, 'This line stays'], 'text')
    looks_as_before(result, 'read-scans', boxes_of('read-scans', 'line'), tolerance=60)


@check('hidden text of a scan goes when its page becomes a picture')
def _(result):
    is_gone(result, [*ACCOUNT, 'Account', 'This line stays'])
    with pikepdf.open(result.file) as pdf:
        assert all(is_picture(page) for page in pdf.pages), 'a page is not a picture'
    equal(boxes_that_are_not_black(result.file, boxes_of('read-scans', 'line')), [], 'open boxes')


@check('a name under a box that is on most other pages is reported')
def _(result):
    equal(
        text_of(result.file),
        ['', *(f'Report {number} about Qamar' for number in range(2, 6))],
        'text',
    )
    equal(pages_that_changed(result, 'frequent'), [1], 'pages that changed')
    looks_as_before(result, 'frequent', boxes_of('frequent', 'first line'))


@check('a file whose list of pages belongs to one of them keeps all pages')
def _(result):
    is_gone(result, NAME)
    words = [
        'Last line of page 1',
        *(f'{word} Last line of page {number}' for number, word in SECOND_TO_LAST),
    ]
    for program in ('poppler', 'mupdf'):
        equal(text_of(result.file, program), words, f'text in {program}')
    looks_as_before(result, 'no-circle', boxes_of('circle', 'name'))


@check('a box over an empty place changes nothing else')
def _(result):
    box = {'page': 0, 'x': 0.02, 'y': 0.97, 'w': 0.1, 'h': 0.02}
    looks_as_before(result, 'tight-lines', [box])
    has_text(result, ['Discount Speed limits', 'Zubair Qamar pays by account 9988776655'])


run_checks()
