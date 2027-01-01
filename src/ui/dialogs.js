'use strict';
// Short messages, questions and the password prompt.
const DC = window.DC;
const { el } = DC;

const toast = document.getElementById('toast');
let toastTimer = 0;

/** A short message at the bottom of the window. Longer texts stay longer. */
DC.toast = text => {
  // An open dialog covers the rest of the page, so the message has to be inside it to be seen.
  const place = document.querySelector('dialog[open]') || document.body;
  if (toast.parentNode !== place) place.append(toast);
  toast.textContent = text;
  toast.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 2000 + text.length * 50);
};

DC.hideToast = () => {
  clearTimeout(toastTimer);
  hideToast();
};

function hideToast() {
  toast.classList.remove('on');
  // Once it has faded it must not be found by a screen reader either.
  toastTimer = setTimeout(() => (toast.textContent = ''), 300);
}

/**
 * Asks something and resolves with the value of the chosen button, or '' when the dialog was closed.
 * buttons: [[label, value, secondary]]
 */
DC.dialog = (title, body, buttons) =>
  new Promise(resolve => {
    const button = ([label, value, secondary]) =>
      el(
        'button',
        {
          type: 'button',
          class: 'btn sm' + (secondary ? ' alt' : ''),
          onclick: () => dialog.close(value),
        },
        label,
      );
    const heading = el('h2', { tabIndex: -1 }, title);
    const dialog = el(
      'dialog',
      { 'aria-label': title },
      heading,
      body,
      el('div', { class: 'bar' }, buttons.map(button)),
    );
    // Browsers do this themselves, except Safari until version 17 while a field has the focus.
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      dialog.close('');
    });
    dialog.addEventListener('close', () => {
      if (dialog.contains(toast)) document.body.append(toast);
      dialog.remove();
      resolve(dialog.returnValue);
    });
    document.body.append(dialog);
    dialog.showModal();
    // Otherwise the first button or link would get the focus, which can be far down in a long text.
    (dialog.querySelector('input,textarea,select') || heading).focus();
  });

DC.closeDialogs = () => {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close('');
};

/** Asks for the password of a file. Resolves with null when the user gives up. */
DC.askPassword = async (name, wasWrong) => {
  const input = el('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Password' });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    input.closest('dialog').close('ok');
  });
  const question =
    '"' +
    name +
    '" is locked. ' +
    (wasWrong ? 'That password did not work. Try again.' : 'Enter its password to continue.');
  const answer = await DC.dialog(
    'Password needed',
    el('div', { class: 'f' }, el('p', {}, question), DC.passwordField(input)),
    [
      ['Unlock', 'ok'],
      ['Cancel', '', true],
    ],
  );
  return answer === 'ok' ? input.value : null;
};

/** A password input with a button that shows what was typed. */
DC.passwordField = input => {
  const button = el(
    'button',
    {
      type: 'button',
      class: 'btn alt sm',
      'aria-pressed': 'false',
      onclick: () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        button.setAttribute('aria-pressed', String(show));
      },
    },
    'Show',
  );
  return el('div', { class: 'secret' }, input, button);
};
