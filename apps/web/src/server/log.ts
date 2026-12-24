import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/**
 * Log of the app: one line per event, with the request and the conversation it belongs to, so that
 * everything about one conversation can be found by its id. As text or, with LOG_FORMAT=json, as
 * JSON for tools that index logs.
 *
 * What people write never goes to the log, nor do the full errors of the AI providers, which carry
 * the conversation with them.
 */
export type LogFields = Readonly<Record<string, string | number | boolean | null | undefined>>;

export interface Logger {
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields, err?: unknown): void;
  error(message: string, fields?: LogFields, err?: unknown): void;
}

// In globalThis so that every bundle of the server shares it.
const holder = globalThis as typeof globalThis & { __logFields?: AsyncLocalStorage<LogFields> };
const current = (holder.__logFields ??= new AsyncLocalStorage<LogFields>());

/** Adds these fields to every line logged while `run` works, in any part of the app. */
export const withLogFields = <T>(fields: LogFields, run: () => T): T =>
  current.run({ ...current.getStore(), ...fields }, run);

export const withRequestId = <T>(run: () => T): T => withLogFields({ request: randomUUID().slice(0, 8) }, run);

/** Id of the request being answered, the same as in its log lines. */
export const requestId = (): string | undefined => current.getStore()?.request as string | undefined;

function describe(err: unknown): LogFields {
  if (!(err instanceof Error)) return err === undefined ? {} : { error: String(err) };
  const cause = err.cause instanceof Error ? ` (${err.cause.message})` : '';
  return { error: `${err.name}: ${err.message}${cause}`, stack: err.stack?.split('\n    ').slice(1, 7).join(' | ') };
}

const textValue = (value: unknown) =>
  typeof value === 'string' && /[\s"]/.test(value) ? JSON.stringify(value) : String(value);

export function logger(
  area: string,
  write: (level: 'info' | 'warn' | 'error', line: string) => void = (level, line) => console[level](line),
): Logger {
  const log = (level: 'info' | 'warn' | 'error', message: string, own: LogFields = {}, err?: unknown) => {
    const fields = Object.entries({ ...current.getStore(), ...own, ...describe(err) }).filter(
      ([, value]) => value !== undefined && value !== null,
    );
    write(
      level,
      process.env.LOG_FORMAT === 'json'
        ? JSON.stringify({ time: new Date().toISOString(), level, area, message, ...Object.fromEntries(fields) })
        : [`[${area}] ${message}`, ...fields.map(([name, value]) => `${name}=${textValue(value)}`)].join(' '),
    );
  };
  return {
    info: (message, fields) => log('info', message, fields),
    warn: (message, fields, err) => log('warn', message, fields, err),
    error: (message, fields, err) => log('error', message, fields, err),
  };
}

/** For tests and scripts. */
export const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };
