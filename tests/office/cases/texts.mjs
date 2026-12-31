// Web pages, Markdown and plain texts, from a file or pasted. samples/texts.py makes the files, and checks/texts.py opens the
// results with other programs.
const URDU = 'یہ اردو متن ہے\nEnglish line 123';
const ANOTHER_FONT = /^Arabic and Urdu text in .* is set in Noto Naskh Arabic/;

export default [
  {
    name: 'saved page as PDF',
    tool: 'html-to-pdf',
    files: ['texts/saved_page.html'],
    notes: [
      /1 picture is stored outside/,
      /design from another file/,
      /1 form field/,
      /1 embedded part/,
    ],
  },
  {
    name: 'saved page as Word',
    tool: 'text-to-word',
    files: ['texts/saved_page.html'],
    notes: [/1 picture is stored/],
  },
  {
    name: 'pasted page as PDF',
    tool: 'html-to-pdf',
    files: [],
    options: { html: '<h1>Pasted</h1><p style="color:red">مرحبا بالعالم</p>' },
    notes: [ANOTHER_FONT],
  },
  {
    name: 'page made by a script',
    tool: 'html-to-pdf',
    files: ['texts/made_by_script.html'],
    error: /builds its content with a script/,
  },
  {
    name: 'no page at all',
    tool: 'html-to-pdf',
    files: [],
    error: /Add an HTML file or paste/,
  },
  { name: 'Markdown as PDF', tool: 'text-to-pdf', files: ['texts/notes.md'] },
  { name: 'Markdown as Word', tool: 'text-to-word', files: ['texts/notes.md'] },
  {
    name: 'Markdown as plain text',
    tool: 'text-to-pdf',
    files: ['texts/notes.md'],
    options: { as: 'txt' },
  },
  {
    name: 'text as PDF on wide paper',
    tool: 'text-to-pdf',
    files: ['texts/list.txt'],
    options: { font: 'Times New Roman', size: 12, orient: 'landscape', paper: 'a3' },
    notes: [ANOTHER_FONT],
  },
  {
    name: 'pasted text as PDF',
    tool: 'text-to-pdf',
    files: [],
    options: { text: URDU },
    notes: [ANOTHER_FONT],
  },
  { name: 'text as Word', tool: 'text-to-word', files: ['texts/list.txt'], silent: true },
  {
    name: 'pasted Markdown as Word',
    tool: 'text-to-word',
    files: [],
    options: { text: '# عنوان\n\n- one\n- two' },
    silent: true,
  },
  {
    name: 'text in an old Arabic character set',
    tool: 'text-to-word',
    files: ['texts/arabic_windows.txt'],
    notes: [/read as Arabic \(Windows\)/],
  },
];
