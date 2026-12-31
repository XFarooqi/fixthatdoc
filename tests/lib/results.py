"""Reads what cases.mjs has saved, for scripts that judge it with other programs than the app itself uses.

Such a script gets <samples folder> <results folder> [<words in the name>] and looks like this:

    sys.path.insert(0, str(Path(__file__).parents[2] / 'lib'))
    from results import check, run_checks

    @check('the name of a case', 'and of another one')
    def the_page_is_a4(result):
        assert size_of(result.file) == A4

    run_checks()
"""

import json
import sys
import traceback
from pathlib import Path

SAMPLES, RESULTS = Path(sys.argv[1]), Path(sys.argv[2])
WORDS = sys.argv[3] if len(sys.argv) > 3 else ''

checks = {}


class Result:
    """What one case has returned: its files, the notes to the files, and the notes of the run."""

    def __init__(self, folder):
        saved = json.loads((folder / 'result.json').read_text(encoding='utf-8'))
        self.name = folder.name
        self.files = [folder / file['name'] for file in saved['files']]
        self.file_notes = [file.get('note') for file in saved['files']]
        self.notes = saved['notes']
        self.error = saved.get('error')

    @property
    def file(self):
        assert len(self.files) == 1, f'{len(self.files)} files instead of one'
        return self.files[0]


def check(*names):
    """Marks the function that judges the results of these cases."""

    def remember(function):
        for name in names:
            assert name not in checks, f'two checks for "{name}"'
            checks[name] = function
        return function

    return remember


def problem_with(result):
    """What the check of a case has found, as a sentence, or None."""
    if result.name not in checks:
        return 'there is no check for this case'
    try:
        checks[result.name](result)
    except Exception as error:  # noqa: BLE001, whatever is wrong with one result, the others are checked
        place = traceback.extract_tb(error.__traceback__)[-1]
        where = f'{Path(place.filename).name}:{place.lineno}'
        return f'{type(error).__name__}: {str(error) or place.line} ({where})'
    return None


def run_checks():
    """Checks every case that ran. A case without a check is a fault, and so is a check without its case."""
    results = [Result(path.parent) for path in sorted(RESULTS.glob('*/result.json'))]
    results = [result for result in results if WORDS in result.name]
    judged = [result for result in results if not result.error]  # cases.mjs has judged the refusals
    problems = {result.name: problem_with(result) for result in judged}
    ran = {result.name for result in results}
    for name in checks:
        if WORDS in name and name not in ran:
            problems[name] = 'this case did not run'
    problems = {name: problem for name, problem in problems.items() if problem}
    for name, problem in problems.items():
        print(f'FAIL  {name}\n      {problem[:1500]}')
    print(f'{len(judged)} results checked, {len(problems)} failed')
    sys.exit(1 if problems or not judged else 0)
