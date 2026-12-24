/**
 * Passwords and card numbers that people paste in the chat. They are taken out when the message
 * arrives, before it is stored, sent to the AI or copied to a ticket: support never needs them.
 *
 * Only what is clearly one is taken out: "my password is Abc123!" is, "my password is not
 * working" is not.
 */
const NAME = String.raw`(?:passwords?|passcode|passphrase|pwd|senhas?)`;
const LINK = String.raw`(?:\s+(?:is|was|é|era|to|para|now|agora)){1,2}\s*:?\s+|\s*[:=]\s*`;
/** It has a digit or a symbol, as passwords do and words do not. Error codes and ticket numbers are something else. */
const VALUE = String.raw`["'“‘]?(?!0x|(?:[A-Z]+-|#)\d+(?![^\s.,;?!]))(?=\S{4,})(?=[^\s"'”’]*(?:[\d@#$%^&*_+=]|![\p{L}\d]))[^\s"'”’]+["'”’]?`;
const PASSWORD = new RegExp(`(?<![\\p{L}\\d])(${NAME}(?:${LINK}))(${VALUE})`, 'giu');
const CARD = /(?<![\d.-])(?:\d[ -]?){12,18}\d(?![\d-])/g;

/** Checksum of card numbers: a long serial number or phone passes it one time in ten. */
function isCard(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, '');
  // First digit of the brands: Visa, Mastercard, Amex, Elo, Discover.
  if (!/^[2-6]/.test(digits) || digits.length < 13) return false;
  let sum = 0;
  [...digits].reverse().forEach((d, i) => {
    const n = Number(d) * (i % 2 === 1 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  });
  return sum % 10 === 0;
}

export const PASSWORD_REMOVED = '[password removed]';
export const CARD_REMOVED = '[card number removed]';

export function withoutSecrets(text: string): string {
  return text
    .replace(PASSWORD, (_, before: string, value: string) => {
      const end = /[.,;?)]+$/.exec(value)?.[0] ?? '';
      return `${before}${PASSWORD_REMOVED}${end}`;
    })
    .replace(CARD, (candidate) => (isCard(candidate) ? CARD_REMOVED : candidate));
}
