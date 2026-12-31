// Loads parts of the page outside a browser. Only what these files need from the page is provided.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';

const CORE = ['errors', 'names', 'detect', 'source', 'page-range', 'tools', 'save'];

/** Runs a file of src in a function of its own, as the build does, and returns the DC it adds to. */
export function load(path, DC) {
  const filename = fileURLToPath(new URL('../../src/' + path, import.meta.url));
  compileFunction(readFileSync(filename, 'utf8'), ['window'], { filename })({ DC });
  return DC;
}

export function loadCore() {
  const DC = { tools: new Map() };
  for (const name of CORE) load('core/' + name + '.js', DC);
  return DC;
}
