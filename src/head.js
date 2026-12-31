// Runs before the first paint, so that a dark page does not flash white while the rest is loading.
// Written for old browsers too, because they need it to show that they are too old.
(function () {
  let theme = null;
  try {
    theme = localStorage.getItem('dc-theme');
    // eslint-disable-next-line no-unused-vars -- "catch" without a name is a mistake in old browsers
  } catch (error) {
    // Some browsers do not allow a page opened from a file to read anything.
  }
  if (!theme) theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
})();
