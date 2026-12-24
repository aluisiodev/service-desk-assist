import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { CaseResult } from './harness';
import type { RunInfo } from './report';

/**
 * A run saved after every case. A free plan can run out of its daily quota before the end: running
 * the same command the next day continues from here instead of spending the quota again.
 */
export interface RunFile extends RunInfo {
  readonly filter: string | null;
  /** Changes when the agent or the cases change: results of different versions are never mixed. */
  readonly version: string;
  readonly complete: boolean;
  readonly results: readonly CaseResult[];
}

type RunKey = Pick<RunFile, 'provider' | 'set' | 'repeat' | 'filter' | 'version'>;

/** Fingerprint of the files that decide the result. */
export function versionOf(root: string, folders: readonly string[]): string {
  const hash = createHash('sha256');
  for (const folder of folders) {
    const files = readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && f.name.endsWith('.ts'))
      .map((f) => join(f.parentPath, f.name))
      .sort();
    for (const file of files) hash.update(relative(root, file).replaceAll('\\', '/')).update(readFileSync(file));
  }
  return hash.digest('hex').slice(0, 12);
}

/** The most recent unfinished run with the same settings and the same version. */
export function findUnfinished(dir: string, key: RunKey): { file: string; run: RunFile } | null {
  if (!existsSync(dir)) return null;
  const matches = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      try {
        const run = JSON.parse(readFileSync(join(dir, name), 'utf8')) as RunFile;
        const same = (Object.keys(key) as (keyof RunKey)[]).every((k) => run[k] === key[k]);
        return same && run.complete === false ? [{ file: join(dir, name), run }] : [];
      } catch {
        return []; // not a run file
      }
    });
  return matches.sort((a, b) => b.run.startedAt.localeCompare(a.run.startedAt))[0] ?? null;
}

/** Written to the side and renamed, so that Ctrl+C in the middle does not leave half a file. */
export function saveRun(dir: string, file: string, run: RunFile): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(run, null, 2));
  renameSync(`${file}.tmp`, file);
}
