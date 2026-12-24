import { describe, expect, it } from 'vitest';
import { isCancellation } from '@/server/drafts/text-replies';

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
    `${'c'.repeat(1900)} shows up every time I open the file`,
  ])('does not cancel: %s', (text) => expect(isCancellation(text)).toBe(false));
});
