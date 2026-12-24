/**
 * GLPI stores descriptions and comments as HTML; the assistant works with plain text.
 * What goes through `textToHtml` must come back identical from `htmlToText`: it is how the core
 * recognizes a comment that was already saved.
 */

export function textToHtml(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<p>${escaped.replace(/\r?\n/g, '<br>')}</p>`;
}

const STORED: Record<string, string> = { '&#38;': '&', '&#60;': '<', '&#62;': '>' };

/** GLPI 10 answers with <, > and & encoded once more; GLPI 11 and later do not. */
export function decodeStored(value: string): string {
  return /[<>]/.test(value) ? value : value.replace(/&#(?:38|60|62);/g, (code) => STORED[code]!);
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntity(whole: string, name: string): string {
  if (!name.startsWith('#')) return NAMED[name.toLowerCase()] ?? whole;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

/** Every pattern here is linear: a ticket can have any size and any content. */
export function htmlToText(stored: string): string {
  const html = decodeStored(stored);
  const isHtml = /<[a-z][^<>]*>/i.test(html);
  // In HTML, only tags break lines.
  const oneLine = isHtml ? html.replace(/(>)?[\r\n]+/g, (_, tag?: string) => tag ?? ' ') : html;
  return oneLine
    .replace(/<br ?\/?>|<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<\/?[a-z!][^<>]*>/gi, '')
    .replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, decodeEntity)
    .trim();
}
