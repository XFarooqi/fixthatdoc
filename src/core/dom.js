'use strict';
// Building page elements.
const DC = window.DC;

/**
 * Creates an element. Attributes that are null, undefined or false are left out, "on…" adds a
 * listener, and children may be nested arrays. Text becomes a text node, so it is never read as HTML.
 */
DC.el = (tag, attributes, ...children) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes || {})) {
    if (value == null || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name === 'class') node.className = value;
    else if (name === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (name in node && name !== 'list' && typeof value !== 'string') node[name] = value;
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat(9).filter(child => child != null && child !== false));
  return node;
};

/** One text as it is, several as a list. */
DC.bullets = texts =>
  texts.length === 1
    ? texts[0]
    : DC.el(
        'ul',
        {},
        texts.map(text => DC.el('li', {}, text)),
      );

const SVG_START =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" ' +
  'stroke-linecap="round" stroke-linejoin="round">';

/** An icon from vendor/page/icons.json. The markup comes from the build, never from a user's file. */
DC.icon = name => {
  const node = DC.el('span', { class: 'ico', 'aria-hidden': 'true' });
  node.innerHTML = SVG_START + (DC.icons[name] || DC.icons.file) + '</svg>';
  return node;
};
