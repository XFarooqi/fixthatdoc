// How the tables of this folder are written.

/**
 * An empty table and a function that gives a name to each tool: adder('merge-pdf')(name, files, options, expected) adds
 * a case. files: one name or a list. See tests/lib/cases.mjs for the rest.
 */
export function newTable() {
  const cases = [];
  const adder =
    tool =>
    (name, files, options = {}, expected = {}) =>
      cases.push({ name, tool, files: [files].flat(), options, ...expected });
  return { cases, adder };
}
