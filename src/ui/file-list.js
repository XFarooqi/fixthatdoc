'use strict';
// The list of added files, with buttons and dragging to change the order.
const DC = window.DC;
const { el, icon } = DC;

DC.MAX_THUMBNAILS = 60; // more would take longer to draw than anyone wants to wait

const thumbnails = new WeakMap(); // source -> { node, password }

/**
 * A small picture of a file. It is drawn once and moved along when the list is drawn again. It is a
 * small canvas, because for an <img> the browser keeps every pixel of the full picture in memory.
 */
DC.thumbnail = source => {
  const known = thumbnails.get(source);
  if (known && known.password === source.password) return known.node;
  const node = el('span', { class: 'thumb' }, DC.ext(source.kind).toUpperCase());
  thumbnails.set(source, { node, password: source.password });
  DC.thumb?.(source).then(
    picture => picture && node.replaceChildren(picture),
    () => {}, // the name of the kind stays
  );
  return node;
};

const iconButton = (name, label, action, attributes) =>
  el(
    'button',
    { type: 'button', class: 'ghost', 'aria-label': label, 'data-do': action, ...attributes },
    icon(name),
  );

/**
 * move(from, to) and remove(index) change the list. roles are labels such as "Front" and "Back".
 * button: one that belongs to the files and stands in the last row.
 */
DC.fileList = ({ files, roles = [], sortable, move, remove, button }) => {
  const canMove = Boolean(sortable && files.length > 1);
  const slots = new Map();
  let dragged = null;

  const row = (file, i) => {
    const role = roles[i] ? roles[i] + ', ' : '';
    const slot = el('span', { class: 'slot' });
    const item = el(
      'li',
      { draggable: canMove },
      files.length <= DC.MAX_THUMBNAILS
        ? DC.thumbnail(file)
        : el('span', { class: 'thumb' }, DC.ext(file.kind).toUpperCase()),
      el(
        'span',
        { class: 'nm' },
        el('b', { title: file.name, dir: 'auto' }, file.name),
        el('small', {}, role, el('span', { class: 'size' }, DC.size(file.size))),
      ),
      slot,
      canMove && [
        iconButton('chevron-up', 'Move ' + file.name + ' up', 'up', {
          disabled: i === 0,
          onclick: () => move(i, i - 1),
        }),
        iconButton('chevron-down', 'Move ' + file.name + ' down', 'down', {
          disabled: i === files.length - 1,
          onclick: () => move(i, i + 1),
        }),
      ],
      i === files.length - 1 && button,
      iconButton('x', 'Remove ' + file.name, 'remove', { onclick: () => remove(i) }),
    );
    slots.set(file, slot);
    // Text cannot be marked with the mouse inside of something that can be dragged.
    slot.addEventListener('focusin', () => (item.draggable = false));
    slot.addEventListener('focusout', () => (item.draggable = canMove));
    if (canMove) makeDraggable(item, i);
    return item;
  };

  const makeDraggable = (item, i) => {
    item.addEventListener('dragstart', event => {
      dragged = i;
      item.classList.add('drag');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/x-dc', String(i)); // Firefox needs some data to start
    });
    item.addEventListener('dragend', () => {
      dragged = null;
      item.classList.remove('drag');
    });
    item.addEventListener('dragover', event => {
      if (dragged === null) return;
      event.preventDefault();
      event.stopPropagation();
      item.classList.add('into');
    });
    item.addEventListener('dragleave', () => item.classList.remove('into'));
    item.addEventListener('drop', event => {
      if (dragged === null) return;
      event.preventDefault();
      event.stopPropagation();
      move(dragged, i);
    });
  };

  const list = el('ul', { class: 'files' }, files.map(row));
  /** An empty place in the row of a file, for fields that an editor has for each file. */
  list.slotOf = file => slots.get(file);
  /** Puts the keyboard focus on a button of a file, or on its Remove button when that one is off. */
  list.focusButton = (index, action) => {
    const item = list.children[DC.clamp(index, 0, files.length - 1)];
    if (!item) return;
    const wanted = item.querySelector('[data-do="' + action + '"]:not(:disabled)');
    (wanted || item.querySelector('[data-do]:not(:disabled)')).focus({ preventScroll: true });
  };
  return list;
};
