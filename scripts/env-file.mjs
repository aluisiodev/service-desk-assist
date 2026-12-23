/** Reading and writing .env without losing comments. No dependencies: it runs before `npm install`. */

const LINE = /^\s*([A-Z][A-Z0-9_]*)\s*=(.*)$/;

/**
 * @param {string} raw
 * @returns {string}
 */
function readValue(raw) {
  const text = raw.trim();
  const quoted = /^(["'])(.*?)\1/.exec(text);
  if (quoted) return quoted[2] ?? '';
  // In .env files, " #" starts a comment.
  return text.replace(/(^|\s+)#.*$/, '').trim();
}

/**
 * Quotes only when needed. There is no escaping that Node and Docker read the same way,
 * so a value that would need it is refused.
 * @param {string} value
 */
export function quote(value) {
  if (/[\r\n]/.test(value)) throw new Error('A value in .env must fit on one line.');
  if (value === '' || /^[\w./:@+,=-]+$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  if (!/["$\\]/.test(value)) return `"${value}"`;
  throw new Error('A value in .env cannot mix single quotes with ", $ or \\.');
}

/**
 * @param {string} content
 * @returns {Record<string, string>}
 */
export function parseEnv(content) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const line of content.split(/\r?\n/)) {
    const match = LINE.exec(line);
    if (match) values[/** @type {string} */ (match[1])] = readValue(match[2] ?? '');
  }
  return values;
}

/**
 * Changes only these variables; the rest of the file, comments included, stays as it is.
 * @param {string} content
 * @param {Record<string, string>} changes
 * @returns {string}
 */
export function updateEnv(content, changes) {
  const pending = new Map(Object.entries(changes));
  const lines = content.split(/\r?\n/).map((line) => {
    const name = LINE.exec(line)?.[1];
    const value = name === undefined ? undefined : pending.get(name);
    if (name === undefined || value === undefined) return line;
    pending.delete(name);
    return `${name}=${quote(value)}`;
  });
  if (pending.size > 0) {
    while (lines.at(-1) === '') lines.pop();
    lines.push('', '# Added by npm run setup', ...[...pending].map(([k, v]) => `${k}=${quote(v)}`), '');
  }
  return lines.join('\n');
}
