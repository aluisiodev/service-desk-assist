import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The databases of this installation, from the terminal or from .env. */

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

export interface Database {
  /** Name of its file in a backup. */
  readonly file: string;
  readonly label: string;
  readonly url: string;
  readonly token: string | undefined;
}

const setting = (name: string) => process.env[name]?.trim() || undefined;
/** A relative path is relative to the folder of the program that uses that database. */
const fromFolder = (folder: string, url: string) =>
  url.startsWith('file:') ? `file:${resolve(root, folder, url.slice('file:'.length))}` : url;

export const databases: readonly Database[] = [
  {
    file: 'app.db',
    label: 'app (conversations, drafts, sessions)',
    url: fromFolder('apps/web', setting('APP_DATABASE_URL') ?? 'file:data/app.db'),
    token: setting('APP_DATABASE_AUTH_TOKEN'),
  },
  // With a real ticket system, the tickets are not here.
  ...((setting('TICKET_SYSTEM') ?? 'builtin') === 'builtin'
    ? [
        {
          file: 'service-desk.db',
          label: 'sample service desk (tickets, people, articles)',
          url: fromFolder('services/service-desk', setting('SERVICE_DESK_DATABASE_URL') ?? 'file:data/service-desk.db'),
          token: setting('SERVICE_DESK_DATABASE_AUTH_TOKEN'),
        },
      ]
    : []),
];

/** File of a local database, to know if it exists before connecting (connecting creates it). */
export const localPath = (url: string): string | null => (url.startsWith('file:') ? url.slice('file:'.length) : null);

export const describeRows = (rows: Record<string, number>): string =>
  Object.entries(rows)
    .filter(([, n]) => n > 0)
    .map(([table, n]) => `${n} ${table}`)
    .join(', ') || 'empty';
