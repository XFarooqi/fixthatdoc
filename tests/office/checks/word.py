"""Compares what became of the files of samples/word.py with the text that Word shows for them.

word.py <samples folder> <results folder> [words in the name of the case]
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import check, lines_of, pages_of, run_checks, without_spaces

TEXTS = {
    'form': """
        Married [☒] Single [☐] Retired [☐]
        City: Lahore, branch: Karachi
        Name: Imran Ahmed
        ☒ agreed""",
    'signs': """
        Paid ✓ open ✗ boxes ☑☒☒□ second font ✓✗
        5 ± 2 mm, dose 50 μg, ≥ 18 years, 37 °C
        Typed ✓ and μg and ✗, field ✓
        Mail ▯ office@example.com""",
    'fields': """
        Dear Mr Khan, file REF-0012
        Printed on 05/06/2026 by Ali
        Written by and checked
        The report is here
        Broken:
        Rs. 12,50,000 after the broken field
        Again: 8 and the end""",
    'boxes': """
        Our staff
        Director
        Accounts
        Sales
        Before
        After
        Old one
        Old two""",
    'diagram': """
        Our steps
        [diagram: Plan the work | Check the sums]""",
    'tracked': """
        1. Scope
        2. Payment is the second clause
        The price is 750 rupees
        One line of three
        Item Rate
        Rice 250
        Moved to the end
        Last line""",
    'nested': """
        Before the cover
        Cover
        End of the wide page
        Upright page
        New form
        Tagged words
        City Lahore
        Word (kan)""",
    'lists': """
        2nd ordinal first
        3rd ordinal second
        Second rule: ordinalText first
        Third rule: ordinalText second
        Part Two: cardinalText first
        Part Three: cardinalText second
        - 2 - numberInDash first
        - 3 - numberInDash second
        ② decimalEnclosedCircle first
        ③ decimalEnclosedCircle second
        ب) arabicAbjad first
        ج) arabicAbjad second
        none first
        none second
        2. thaiLetters first
        3. thaiLetters second""",
    'clauses': """
        Article I. Scope
        1. The work
        2. The place
        (a) The hall
        (b) The yard
        Article II. Price
        3. The sum
        (a) In rupees""",
    'letterhead': """
        Sample Traders, Lahore
        Dear Sir,
        Thank you.""",
    'linked': """
        Logo:""",
    'formulas': """
        Load 5 x 10⁶ N, 10⁻³ mm
        Fee Rs. 500¹ on the 1st day
        Triangle: A=(1/2)bh
        Interest: S=P(1+(r/100))¹²
        Root: x=√(a+16)
        Sum: ∑ (i=1 to 10) x
        Ratio: (a+b)/(c-1)""",
}
TEXTS['other_prefix'] = TEXTS['fields']
# No built-in font has ② and ③, so they are drawn. The letters for a search lie on top.
PICTURES = {'boxes': 3, 'diagram': 1, 'letterhead': 1, 'lists': 2}
SIZES = {'nested': [(842, 595), (612, 792)]}


def in_plain_letters(text):
    """Without brackets: they change sides in Arabic."""
    return without_spaces(text).replace('(', '').replace(')', '')


@check(*(f'{name} as text' for name in TEXTS))
def the_text_has_these_lines(result):
    lines = lines_of(result.file.read_text(encoding='utf-8-sig'))
    wanted = lines_of(TEXTS[result.name.removesuffix(' as text')])
    missing = [line for line in wanted if line not in lines]
    surplus = [line for line in lines if line not in wanted]
    assert not missing and not surplus, f'without {missing}, but with {surplus}'


@check(*(f'{name} as PDF' for name in TEXTS))
def the_pdf_has_these_lines(result):
    name = result.name.removesuffix(' as PDF')
    pages = pages_of(result.file)
    wanted = lines_of(TEXTS[name])
    found = in_plain_letters(''.join(page.get_text() for page in pages))
    missing = [line for line in wanted if in_plain_letters(line) not in found]
    assert not missing, f'without {missing}'
    surplus = len(found) - len(in_plain_letters(''.join(wanted)))
    assert surplus == 0, f'{surplus} letters more than the text'
    pictures = sum(len(page.get_images()) for page in pages)
    assert pictures == PICTURES.get(name, 0), f'{pictures} pictures'
    sizes = [(round(page.rect.width), round(page.rect.height)) for page in pages]
    assert sizes == SIZES.get(name, sizes), f'the pages have the sizes {sizes}'


run_checks()
