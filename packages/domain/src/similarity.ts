/**
 * Simple, deterministic text similarity, used to:
 *  - find candidates for a duplicate ticket;
 *  - search help center articles.
 *
 * For 5–10 articles and a few tickets per person, term overlap works well and costs
 * nothing. The agent still confirms with the employee before updating a ticket.
 * Embeddings are a possible next step (see docs/architecture.md).
 */

// prettier-ignore
const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'from', 'with', 'without',
  'about', 'into', 'over', 'up', 'out', 'off', 'as', 'than', 'then', 'that', 'this', 'these', 'those', 'there',
  'here', 'it', 'its', 'he', 'she', 'they', 'them', 'we', 'us', 'our', 'you', 'your', 'me', 'my', 'mine', 'is', 'am',
  'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did', 'don', 'doesn', 'didn', 'isn', 'won', 'wasn', 'hasn', 'haven', 'has', 'have',
  'had', 'can', 'cannot', 'could', 'will', 'would', 'should', 'not', 'no', 'yes', 'so', 'just', 'very', 'more',
  'most', 'some', 'any', 'all', 'how', 'what', 'when', 'where', 'which', 'who', 'why', 'since', 'after', 'before',
  'again', 'still', 'also', 'get', 'gets', 'got', 'getting', 'need', 'want', 'please', 'hello', 'hey', 'thanks',
  'morning', 'afternoon', 'today', 'yesterday',
]);

/** Lowercase, no accents, only letters/digits and spaces. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Simple stemmer for English: drops plurals and a few common endings, so "crashes" matches "crashing". */
function stem(token: string): string {
  if (token.length <= 4 || /^\d+$/.test(token)) return token;
  return token
    .replace(/ies$/, 'y')
    .replace(/(ing|ed|(?<!s)s)$/, '')
    .replace(/e$/, '')
    .replace(/([^aeiou])\1$/, '$1');
}

/** Relevant terms, unique, in order of appearance. */
export function tokenize(text: string): string[] {
  const seen = new Set<string>();
  for (const raw of normalizeText(text).split(' ')) {
    if (raw.length < 3 && !/^\d+$/.test(raw)) continue;
    if (STOPWORDS.has(raw)) continue;
    const token = stem(raw);
    if (token.length >= 2) seen.add(token);
  }
  return [...seen];
}

/**
 * Overlap coefficient: |A ∩ B| / min(|A|, |B|), between 0 and 1.
 * Favors short texts (the employee's message) contained in long ones (the ticket).
 */
export function textSimilarity(a: string, b: string): number {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / Math.min(ta.size, tb.size);
}
