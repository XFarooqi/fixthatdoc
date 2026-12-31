// The jobs of this folder. See tests/run.mjs.
export default ({ browser }) => ({
  jobs: {
    page: [['page.mjs']],
    loading: [['loading.mjs']],
    files: [['files.mjs']],
    runs: [['runs.mjs']],
    history: [['history.mjs']],
    boxes: [['boxes.mjs']],
    'every tool, PDF files': [['every-tool.mjs', 'PDF files']],
    'every tool, pictures': [['every-tool.mjs', 'pictures']],
    'every tool, documents': [['every-tool.mjs', 'documents']],
    'damaged PDF files': [['damaged.mjs', 'PDF files']],
    'damaged pictures': [['damaged.mjs', 'pictures']],
    'damaged documents': [['damaged.mjs', 'documents']],
    // The findings do not depend on the browser.
    ...(browser === 'chromium' && {
      'accessibility light': [['accessibility.mjs', 'light']],
      'accessibility dark': [['accessibility.mjs', 'dark']],
    }),
  },
});
