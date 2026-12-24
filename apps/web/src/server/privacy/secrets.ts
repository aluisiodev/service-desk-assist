/**
 * Passwords and card numbers that people paste in the chat. They are taken out when the message
 * arrives, before it is stored, sent to the AI or copied to a ticket: support never needs them.
 *
 * Only what is clearly one is taken out: "my password is Abc123!" is, "my password is not
 * working" and "reset the password to Office365" are not. Changing what the person meant would
 * also change the ticket.
 */
const NAME = String.raw`(?:passwords?|passcode|passphrase|pwd|senhas?)`;
/** "password for the VPN", "senha do email". */
const OF = String.raw`(?:\s+(?:for|to|of|on|do|da|de|dos|das|no|na)(?:\s+[\p{L}\d-]+){1,3}?)`;
const IS = String.raw`(?:\s+(?:is|was|é|eh|era)(?:\s+(?:now|agora))?|\s+(?:now|agora)\s+(?:is|é))\s*:?\s+`;
/** Only somebody who changed it says what it is now. "Reset the password to…" names a system. */
const CHANGED = String.raw`(?:changed|set|updated|switched|mudei|troquei|alterei|defini)(?:\s+[\p{L}\d-]+){0,3}?\s+`;
const TO = String.raw`\s+(?:to|para|pra)\s*:?\s+`;

/** Addresses, error codes, ticket numbers and products also have digits and symbols. */
const NOT_A_PASSWORD = String.raw`(?!0x|https?:|www\.|(?:[A-Z]+-|#)\d+(?![^\s.,;?!])|[^\s@]+@[^\s@]+\.\p{L}{2,}(?![^\s.,;?!)]))`;
const PRODUCT = String.raw`(?!(?:(?:microsoft|ms|office|dynamics|[om])-?365|(?:windows|win|office|outlook|excel|sharepoint|exchange|sap|erp|crm|sql|server|wi-?fi|vpn)-?\d+)(?![^\s.,;?!)]))`;
const OPEN = String.raw`["'“‘]?`;
const REST = String.raw`[^\s"'”’]+["'”’]?`;
/** It has a digit or a symbol, as passwords do and words do not. */
const VALUE = String.raw`${OPEN}${NOT_A_PASSWORD}(?=\S{4,})(?=[^\s"'”’]*(?:[\d@#$%^&*_+=]|![\p{L}\d]))${REST}`;
/** Letters, digits and a symbol: a password even when nothing says so ("password Abc123!"). */
const STRONG = String.raw`${OPEN}${NOT_A_PASSWORD}${PRODUCT}(?=\S{6,})(?=[^\s"'”’]*\p{L})(?=[^\s"'”’]*\d)(?=[^\s"'”’]*[@#$%^&*!+=])${REST}`;

const START = String.raw`(?<![\p{L}\d])`;
const PASSWORDS = [
  // "my password is Abc123", "a senha do email é Abc@123", "password: hunter2"
  `(${NAME}(?:${OF}?${IS}|\\s*[:=]\\s*))(${VALUE})`,
  // "I changed my password to Winter2026"
  `(${CHANGED}${NAME}${OF}?${TO})(${PRODUCT}${VALUE})`,
  // "password Abc123!", "senha do email: Abc@123"
  `(${NAME}${OF}?(?:\\s*[:=]\\s*|${TO}|\\s+(?:e\\s+)?))(${STRONG})`,
].map((source) => new RegExp(START + source, 'giu'));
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
  const hide = (_: string, before: string, value: string) => {
    const end = /[.,;?)]+$/.exec(value)?.[0] ?? '';
    return `${before}${PASSWORD_REMOVED}${end}`;
  };
  return PASSWORDS.reduce((clean, pattern) => clean.replace(pattern, hide), text).replace(CARD, (candidate) =>
    isCard(candidate) ? CARD_REMOVED : candidate,
  );
}
