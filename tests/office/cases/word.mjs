// Word files in which a part of the text once went missing or changed. samples/word.py makes them, and checks/word.py knows
// what Word shows for them.
const EXPECTED = {
  form: { never: [/form/] },
  signs: { notes: [/1 sign in the font FontAwesome could not be read. It is marked with ▯/] },
  fields: {
    notes: [
      /1 part of the text \(AUTHOR\) is missing.*press Ctrl\+A and then F9/,
      /changes to the current one.*: 05\/06\/2026\.$/,
    ],
  },
  boxes: { notes: [/7 text boxes were/] },
  diagram: { notes: [/^1 diagram \(SmartArt\) could not be drawn/], never: [/chart/] },
  tracked: { notes: [/as if all of them were accepted/] },
  nested: { notes: [/1 part of this file is stored in another format/] },
  lists: { notes: [/not known here \(thaiLetters\) were written as 1, 2, 3/] },
  clauses: { never: [/list|number/i] },
  letterhead: { notes: [/^1 text box was/] },
  linked: { notes: [/^1 picture is stored outside this file/], never: [/could not be read/] },
  other_prefix: { notes: [/^1 part of the text \(AUTHOR\) is missing/], never: [/picture/] },
  formulas: { notes: [/5 formulas were written in one line/] },
};

export default Object.entries(EXPECTED).flatMap(([name, expected]) => {
  const files = [`word/${name}.docx`];
  return [
    {
      name: `${name} as text`,
      tool: 'word-to-text',
      files,
      options: { format: 'txt' },
      ...expected,
    },
    { name: `${name} as PDF`, tool: 'word-to-pdf', files, ...expected },
  ];
});
