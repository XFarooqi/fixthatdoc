'use strict';
// Light and dark. src/head.js has already applied the saved or the system setting.
const DC = window.DC;

const page = document.documentElement;
const button = document.getElementById('theme');

const systemTheme = () => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const draw = () => button.replaceChildren(DC.icon(page.dataset.theme === 'dark' ? 'sun' : 'moon'));

/** Someone who goes back to the look of the system wants the page to follow the system again. */
function remember(theme) {
  try {
    if (theme === systemTheme()) localStorage.removeItem('dc-theme');
    else localStorage.setItem('dc-theme', theme);
  } catch {
    // Some browsers do not allow a page opened from a file to store anything.
  }
}

button.addEventListener('click', () => {
  page.dataset.theme = page.dataset.theme === 'dark' ? 'light' : 'dark';
  remember(page.dataset.theme);
  draw();
});
draw();
