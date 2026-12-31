// The jobs of this folder. See tests/run.mjs.
export default () => ({
  makeSamples: [['samples/cards.py']],
  jobs: {
    papers: [['../lib/cases.mjs', 'cases/papers.mjs'], ['checks/papers.py']],
    results: [['results.mjs']],
    editors: [['editors.mjs']],
    'photo sheet': [['photo-sheet.mjs']],
  },
});
