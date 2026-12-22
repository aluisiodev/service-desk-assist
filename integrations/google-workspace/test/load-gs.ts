import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

/**
 * Loads .gs files in Node. In Apps Script all files share a single global scope; here the effect is
 * the same: it joins the sources and runs them in an isolated context (the `vm` module), with the
 * Google services (SpreadsheetApp, UrlFetchApp…) replaced by imitations when the test needs them.
 */
export function loadGs<T>(files: readonly string[], exposed: readonly string[], services: object = {}): T {
  const source = files.map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
  const context = createContext({ console, ...services });
  return runInContext(`${source}\n;({ ${exposed.join(', ')} })`, context) as T;
}

/** Objects created inside `vm` have another prototype; the JSON copy lets us compare them with toEqual. */
export const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
