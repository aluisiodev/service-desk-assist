import { createHash } from 'node:crypto';

/**
 * Imitação mínima dos serviços do Google usados pelo script, só com o que ele chama. Serve para
 * testar o fluxo inteiro (planilha → API → e-mail → log) sem conta Google. Não substitui o teste
 * de verdade no Forms: aqui só provamos a nossa lógica, não o comportamento do Google.
 */
export type Cell = string | number | boolean | Date;

export class FakeSheet {
  constructor(
    readonly name: string,
    readonly rows: Cell[][],
    readonly formUrl: string | null = null,
    public maxColumns = 26,
  ) {}
  getName = () => this.name;
  getFormUrl = () => this.formUrl;
  getLastRow = () => this.rows.length;
  getLastColumn = () => Math.max(0, ...this.rows.map((r) => r.length));
  getMaxColumns = () => this.maxColumns;
  insertColumnsAfter = (_after: number, count: number) => void (this.maxColumns += count);
  appendRow = (row: Cell[]) => void this.rows.push([...row]);
  getRange(row: number, column: number, height = 1, width = 1) {
    if (column + width - 1 > this.maxColumns) throw new Error('Coordenadas fora da planilha.');
    const set = (r: number, c: number, value: Cell) => {
      const line = (this.rows[r] ??= []);
      while (line.length < c) line.push('');
      line[c] = value;
    };
    return {
      getSheet: () => this,
      getRow: () => row,
      getValues: () =>
        Array.from({ length: height }, (_, r) =>
          Array.from({ length: width }, (_v, c) => this.rows[row - 1 + r]?.[column - 1 + c] ?? ''),
        ),
      setValues: (values: Cell[][]) =>
        values.forEach((line, r) => line.forEach((v, c) => set(row - 1 + r, column - 1 + c, v))),
      setValue: (value: Cell) => set(row - 1, column - 1, value),
    };
  }
  /** Linha como { cabeçalho: valor }, para as verificações. */
  record(row: number): Record<string, Cell> {
    return Object.fromEntries((this.rows[0] ?? []).map((h, i) => [String(h), this.rows[row - 1]?.[i] ?? '']));
  }
}

export interface FakeRequest {
  readonly url: string;
  readonly options: { method: string; payload: string; headers: Record<string, string> };
}
export interface FakeReply {
  readonly http: number;
  readonly body: unknown;
  readonly headers?: Record<string, string>;
}

export function createFakeGoogle(opts: {
  sheet: FakeSheet;
  properties: Record<string, string>;
  /** Responde cada chamada HTTP; lançar um erro imita falha de rede. */
  fetch: (request: FakeRequest) => FakeReply;
}) {
  const sheets = [opts.sheet];
  const emails: { to: string; subject: string; body: string }[] = [];
  const sleeps: number[] = [];
  const triggers: { handler: string }[] = [];
  const spreadsheet = {
    getId: () => 'planilha-1',
    getSheets: () => sheets,
    getSheetByName: (name: string) => sheets.find((s) => s.name === name) ?? null,
    insertSheet: (name: string) => {
      const created = new FakeSheet(name, []);
      sheets.push(created);
      return created;
    },
  };
  const services = {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, flush: () => {} },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: (name: string) => opts.properties[name] ?? null }),
    },
    UrlFetchApp: {
      fetch: (url: string, options: FakeRequest['options']) => {
        const reply = opts.fetch({ url, options });
        return {
          getResponseCode: () => reply.http,
          getContentText: () => (typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)),
          getHeaders: () => reply.headers ?? {},
        };
      },
    },
    MailApp: { sendEmail: (mail: { to: string; subject: string; body: string }) => void emails.push(mail) },
    Utilities: {
      sleep: (ms: number) => void sleeps.push(ms),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // O Apps Script devolve bytes com sinal (-128 a 127), como em Java.
      computeDigest: (_algorithm: string, text: string) => [
        ...new Int8Array(createHash('sha256').update(text, 'utf8').digest()),
      ],
      formatDate: (date: Date) =>
        new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })
          .format(date)
          .replace(', ', ' às '),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ ...t, getHandlerFunction: () => t.handler })),
      deleteTrigger: (t: { handler: string }) =>
        void triggers.splice(
          triggers.findIndex((x) => x.handler === t.handler),
          1,
        ),
      newTrigger: (handler: string) => ({
        forSpreadsheet: () => ({ onFormSubmit: () => ({ create: () => void triggers.push({ handler }) }) }),
      }),
    },
  };
  return { services, sheets, emails, sleeps, triggers, log: () => sheets.find((s) => s.name === 'Log') };
}
