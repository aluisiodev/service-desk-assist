import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

/**
 * Carrega arquivos .gs no Node. No Apps Script todos os arquivos dividem um único escopo global;
 * aqui o efeito é o mesmo: junta os fontes e roda num contexto isolado (módulo `vm`), com os
 * serviços do Google (SpreadsheetApp, UrlFetchApp…) trocados por imitações quando o teste precisa.
 */
export function loadGs<T>(files: readonly string[], exposed: readonly string[], services: object = {}): T {
  const source = files.map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
  const context = createContext({ console, ...services });
  return runInContext(`${source}\n;({ ${exposed.join(', ')} })`, context) as T;
}

/** Objetos criados dentro do `vm` têm outro protótipo; a cópia via JSON permite comparar com toEqual. */
export const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
