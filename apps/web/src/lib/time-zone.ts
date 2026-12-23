export const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

/**
 * Time zone of the company (TIME_ZONE in .env). The browser reads it from <html>, so the same build
 * works for any company and both sides show the same time.
 */
export function companyTimeZone(): string {
  const zone = typeof document === 'undefined' ? process.env.TIME_ZONE : document.documentElement.dataset['timeZone'];
  return zone?.trim() || DEFAULT_TIME_ZONE;
}
