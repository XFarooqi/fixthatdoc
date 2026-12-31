"""No note and no refusal may show what only a programmer understands.

wording.py <samples folder> <results folder>
"""

import json
import re
import sys
from pathlib import Path

RESULTS = Path(sys.argv[2])
LEFTOVERS = re.compile(r'undefined|\bNaN\b|\[object|\bnull\b|\$\{|Error:|\u2014')

sentences = [
    sentence
    for path in sorted(RESULTS.glob('*/result.json'))
    for result in [json.loads(path.read_text(encoding='utf-8'))]
    for sentence in [*result['notes'], result.get('error')]
    if sentence
]
faults = [sentence for sentence in sentences if LEFTOVERS.search(sentence)]
for fault in faults:
    print('FAIL  ' + fault)
print(f'{len(sentences)} sentences read, {len(faults)} failed')
sys.exit(1 if faults else 0)
