'use strict';
// Writes values into the fields of a form.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});
const F = (DC.pdfForm ||= {});

/** { name: value } as the engine wants it. */
function checkedValues(fields, values) {
  const byName = new Map(fields.map(field => [field.name, field]));
  const checked = {};
  for (const [name, value] of Object.entries(values)) {
    if (!byName.has(name)) throw new UserError(`This form has no field called "${name}".`);
    checked[name] = F.checked(byName.get(name), value);
  }
  return checked;
}

function refuseMissing(letters, title) {
  const missing = letters.filter(letter => letter.trim());
  if (!missing.length) return;
  const isOne = missing.length === 1;
  throw new UserError(
    `${title === undefined ? 'No' : `In "${title}": no`} built-in font has ${
      isOne ? 'this character' : 'these characters'
    }: ${missing.slice(0, 20).join(' ')}. Take ${isOne ? 'it' : 'them'} out and try again.`,
  );
}

/**
 * Draws all values that need it: new ones, and old ones without a picture or with an outdated one, which would vanish
 * otherwise. Returns { overlay, looks, cut }. looks: the page of the overlay for each "name|number of the box".
 */
async function drawValues(fields, values) {
  const overlay = await P.overlay();
  const looks = {};
  const cut = new Set();
  const wanted = fields.filter(
    ({ name, type, stale }) => F.WRITTEN.has(type) && (name in values || stale),
  );
  if (!wanted.length) return { overlay: null, looks, cut: [] };
  const text = await overlay.text();
  const missing = () => [...(text.missing || [])];
  let unable; // the first field with a letter that no font has
  for (const field of wanted) {
    const value = field.name in values ? values[field.name] : F.current(field);
    const before = missing().length;
    field.widgets.forEach((widget, i) => {
      if (!(widget.W > 0 && widget.H > 0)) return;
      looks[`${field.name}|${i}`] = overlay.count;
      if (!F.drawValue(text, overlay, field, widget, value) && !widget.hidden)
        cut.add(F.title(field));
    });
    if (missing().length > before) unable ??= F.title(field);
  }
  refuseMissing(missing(), unable);
  const bytes = overlay.count ? await overlay.bytes() : null;
  refuseMissing(missing(), unable); // some are only noticed when the fonts are put in
  return { overlay: bytes, looks, cut: [...cut] };
}

/** The engine wants a single choice of a list by itself, and `false` when no box is on. */
function forEngine({ type }, value) {
  if (type === 'list' && value.length === 1) return value[0];
  return type === 'check' ? value || false : value;
}

/**
 * Fills a file. info: what the engine says about its form. values: { name: value }, see fill-form.js.
 * Returns { bytes, cut }. cut: the titles of fields whose value does not fit into its box.
 */
F.fill = async (bytes, info, values, { flatten = false, ctx = null } = {}) => {
  const checked = checkedValues(info.fields, values);
  const { overlay, looks, cut } = await drawValues(info.fields, checked);
  for (const field of info.fields)
    if (field.name in checked) checked[field.name] = forEngine(field, checked[field.name]);
  const step = { op: 'fill', values: checked, overlay, looks, flatten };
  const result = await P.engine('edit', { bytes, steps: [step] }, null, ctx ? P.job(ctx) : {});
  const [undrawn] = result.out?.[0]?.undrawn || [];
  if (undrawn && flatten)
    throw new UserError(
      `The value of "${undrawn}" could not be drawn, so making the form final would lose it. Turn "Make it final" off.`,
    );
  return { bytes: result.bytes, cut };
};
