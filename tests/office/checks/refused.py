"""Nothing active may be left in what became of hostile files, and the text of deep and large files has to be there.

refused.py <samples folder> <results folder> [words in the name of the case]
"""

import re
import sys
import zipfile
from pathlib import Path

import docx
import openpyxl
import pikepdf

sys.path.insert(0, str(Path(__file__).parent))
from common import assert_shows, check, mupdf_text, pages_of, run_checks

ACTIVE_HTML = re.compile(
    r'<script|<[a-z][^>]*\s(on[a-z]+|srcdoc)\s*=|<(iframe|object|embed|form)\b'
    r'|(href|src)\s*=\s*["\']?\s*(javascript|file|vbscript):|(src|srcset)\s*=\s*["\']?https?:',
    re.IGNORECASE,
)
ACTIVE_MARKDOWN = re.compile(
    r'<[a-z]|\]\((javascript|file|vbscript):|!\[[^\]]*\]\(http', re.IGNORECASE
)
HARMLESS_LINK = re.compile(r'https?:|mailto:|tel:')


@check('evil Word file to PDF', 'evil page to PDF', 'evil Markdown to PDF')
def a_pdf_only_has_harmless_links(result):
    with pikepdf.open(result.file) as document:
        assert '/OpenAction' not in document.Root and '/AA' not in document.Root
        assert '/JavaScript' not in document.Root.get('/Names', {})
        actions = [
            annotation['/A']
            for page in document.pages
            for annotation in page.get('/Annots', [])
            if '/A' in annotation
        ]
        kinds = {str(action['/S']) for action in actions}
        assert kinds <= {'/URI'}, f'the actions are {kinds}'
        links = {str(action['/URI']) for action in actions}
    assert links == {'https://example.com'}, f'the links are {links}'
    assert_shows(result.file, 'good link')


@check('evil Word file to html')
def a_page_has_nothing_active(result):
    text = result.file.read_text(encoding='utf-8')
    active = ACTIVE_HTML.search(text)
    assert not active, f'active: {active}'
    assert '&lt;b&gt;not bold&lt;/b&gt;' in text and 'https://example.com' in text, text[-500:]


@check('evil Word file to md')
def markdown_has_nothing_active(result):
    text = result.file.read_text(encoding='utf-8')
    active = ACTIVE_MARKDOWN.search(text.replace('\\<', ''))
    assert not active, f'active: {active} in {text}'
    assert '(https://example.com)' in text, text


@check('evil page to Word', 'evil Markdown to Word')
def a_word_file_only_has_harmless_links(result):
    with zipfile.ZipFile(result.file) as package:
        names = package.namelist()
        links = ''.join(package.read(name).decode() for name in names if name.endswith('.rels'))
    assert not [name for name in names if 'vba' in name.lower() or name.endswith('.bin')], names
    targets = [
        target
        for link in re.findall(r'<Relationship [^>]*TargetMode="External"[^>]*>', links)
        for target in re.findall(r'Target="([^"]*)"', link)
    ]
    assert targets and all(map(HARMLESS_LINK.match, targets)), f'the links are {targets}'
    assert 'good link' in ''.join(text.text for text in docx.Document(result.file).paragraphs)


@check('huge picture in a letter')
def the_letter_is_there(result):
    assert_shows(result.file, 'A small letter')


@check('deep tables in Word', 'deep tables on a page', 'deep quotes in Markdown')
def the_result_has_a_page(result):
    assert pages_of(result.file)


@check('deep lists on a page', 'deep lists in Markdown')
def the_result_can_be_opened(result):
    assert docx.Document(result.file).paragraphs


@check('deep JSON')
def the_value_is_there(result):
    assert openpyxl.load_workbook(result.file).active.max_row


@check('too many rows on paper')
def the_first_rows_are_there(result):
    # The first row comes again on every page.
    rows = 20000 + len(pages_of(result.file)) - 1
    assert mupdf_text(result.file).split() == ['1', '2'] * rows


@check('one long line')
def every_character_is_there(result):
    text = ''.join(mupdf_text(result.file).split())
    assert text == '0123456789' * 100_000, f'{len(text)} characters'


run_checks()
