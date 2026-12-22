import type { Row } from '@libsql/client';

/** Typed column reading: fails loudly if the database holds something unexpected. */

export function text(row: Row, column: string): string {
  const value = row[column];
  if (typeof value === 'string') return value;
  throw new Error(`Column "${column}": expected text, got ${typeof value}`);
}

export function nullableText(row: Row, column: string): string | null {
  const value = row[column];
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  throw new Error(`Column "${column}": expected text or null, got ${typeof value}`);
}

export function integer(row: Row, column: string): number {
  const value = row[column];
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  throw new Error(`Column "${column}": expected a number, got ${typeof value}`);
}

export function nullableNumber(row: Row, column: string): number | null {
  const value = row[column];
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  throw new Error(`Column "${column}": expected a number or null, got ${typeof value}`);
}
