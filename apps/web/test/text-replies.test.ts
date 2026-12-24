import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { isApproval, isCancellation } from '@/server/drafts/text-replies';

/**
 * Runs a synchronous check with a time limit. A slow regular expression holds the whole process,
 * so without the limit this test would hang instead of failing.
 */
const within = <T>(ms: number, check: () => T): T => runInNewContext('check()', { check }, { timeout: ms }) as T;

describe('cancelling a draft by text', () => {
  it.each(['cancel', 'Cancel it, please!', 'never mind', 'Forget about it', 'discard the draft', 'drop that, thanks'])(
    'cancels: %s',
    (text) => expect(isCancellation(text)).toBe(true),
  );

  it.each([
    '',
    'please cancel',
    'cancel my meeting',
    'I forgot my password',
    'never mind the draft, forget about it please',
  ])('does not cancel: %s', (text) => expect(isCancellation(text)).toBe(false));
});

describe('long messages do not hold the server', () => {
  const code = 'c'.repeat(1900);

  it.each([
    ['a long code and other words', `${code} shows up every time I open the file`],
    ['a long code in the middle', `cancel ${code} shows up every time I open the file`],
    ['a long code alone', code],
    ['a long code with symbols', `${'0x9f/'.repeat(380)} shows up every time I open the file`],
    ['the same word many times', 'cancel '.repeat(280)],
    ['many short words', 'a '.repeat(990)],
  ])('%s', (_, text) => {
    expect(within(50, () => isCancellation(text))).toBe(false);
    expect(within(50, () => isApproval(text))).toBe(false);
  });
});
