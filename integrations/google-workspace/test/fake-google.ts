import { createHash } from 'node:crypto';

/**
 * Minimal imitation of the Google services the script uses, with only what it calls. It lets us
 * test the whole flow (spreadsheet → API → email → log) without a Google account. It does not
 * replace the real test in Forms: here we only prove our own logic, not Google's behavior.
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
  /** Text and color of each conditional formatting rule. */
  formatRules: { text: string; color: string; firstRow: number }[] = [];
  setConditionalFormatRules = (rules: typeof this.formatRules) => void (this.formatRules = [...rules]);
  clear = () => void this.rows.splice(0);
  getRange(row: number, column: number, height = 1, width = 1) {
    if (column + width - 1 > this.maxColumns) throw new Error('Coordinates outside the sheet.');
    const set = (r: number, c: number, value: Cell) => {
      const line = (this.rows[r] ??= []);
      while (line.length < c) line.push('');
      line[c] = value;
    };
    const range = {
      getSheet: () => this,
      getRow: () => row,
      // The look of the cells does not matter for the tests.
      setFontWeight: () => range,
      setFontSize: () => range,
      setBackground: () => range,
      getValues: () =>
        Array.from({ length: height }, (_, r) =>
          Array.from({ length: width }, (_v, c) => this.rows[row - 1 + r]?.[column - 1 + c] ?? ''),
        ),
      setValues: (values: Cell[][]) =>
        values.forEach((line, r) => line.forEach((v, c) => set(row - 1 + r, column - 1 + c, v))),
      setValue: (value: Cell) => set(row - 1, column - 1, value),
    };
    return range;
  }
  /** Row as { header: value }, for the assertions. */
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
  /** Answers each HTTP call; throwing an error imitates a network failure. */
  fetch: (request: FakeRequest) => FakeReply;
  /** The script's clock. Waits (Utilities.sleep) move it forward. */
  now?: Date;
}) {
  let now = (opts.now ?? new Date('2026-12-23T11:05:00.000Z')).getTime();
  class FakeDate extends Date {
    constructor(...args: [] | [string | number]) {
      super(...((args.length ? args : [now]) as [number]));
    }
    static override now = () => now;
  }
  const sheets = [opts.sheet];
  const emails: { to: string; subject: string; body: string }[] = [];
  const sleeps: number[] = [];
  const triggers: { handler: string }[] = [];
  /** Names of the locks in use. A test can add one to imitate another run in progress. */
  const locks = new Set<string>();
  const spreadsheet = {
    getId: () => 'spreadsheet-1',
    getUrl: () => 'https://spreadsheet.test',
    getSheets: () => sheets,
    getSheetByName: (name: string) => sheets.find((s) => s.name === name) ?? null,
    insertSheet: (name: string) => {
      const created = new FakeSheet(name, []);
      sheets.push(created);
      return created;
    },
  };
  const services = {
    Date: FakeDate,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => spreadsheet,
      flush: () => {},
      newConditionalFormatRule: () => {
        const rule = { text: '', color: '', firstRow: 0 };
        const builder = {
          whenTextEqualTo: (text: string) => ((rule.text = text), builder),
          setBackground: (color: string) => ((rule.color = color), builder),
          setRanges: (ranges: { getRow(): number }[]) => ((rule.firstRow = ranges[0]!.getRow()), builder),
          build: () => rule,
        };
        return builder;
      },
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => !locks.has('script') && !!locks.add('script'),
        releaseLock: () => void locks.delete('script'),
      }),
    },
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
      sleep: (ms: number) => {
        sleeps.push(ms);
        now += ms;
      },
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // Apps Script returns signed bytes (-128 to 127), as Java does.
      computeDigest: (_algorithm: string, text: string) => [
        ...new Int8Array(createHash('sha256').update(text, 'utf8').digest()),
      ],
      formatDate: (date: Date) =>
        new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })
          .format(date)
          .replace(', ', ' at '),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ ...t, getHandlerFunction: () => t.handler })),
      deleteTrigger: (t: { handler: string }) =>
        void triggers.splice(
          triggers.findIndex((x) => x.handler === t.handler),
          1,
        ),
      newTrigger: (handler: string) => {
        const create = () => void triggers.push({ handler });
        const clock = { everyDays: () => clock, atHour: () => clock, inTimezone: () => clock, create };
        return { forSpreadsheet: () => ({ onFormSubmit: () => ({ create }) }), timeBased: () => clock };
      },
    },
  };
  const sheetNamed = (name: string) => sheets.find((s) => s.name === name);
  return {
    services,
    sheets,
    emails,
    sleeps,
    triggers,
    locks,
    sheetNamed,
    log: () => sheetNamed('Log'),
    advance: (ms: number) => void (now += ms),
  };
}
