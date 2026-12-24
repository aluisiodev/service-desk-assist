/**
 * CSRF protection on routes that change state: besides the SameSite=Lax cookie,
 * requires the request to come from the app's own origin.
 *
 * Behind a proxy (Render, for example) the Next server sees itself as
 * `localhost:<port>`, and the host in `req.url` no longer matches the `Origin` the browser
 * sends. So the origin is compared with the hosts that identify the app itself:
 *   - the one in `req.url` (direct access, development and tests);
 *   - the `Host` header and the first `X-Forwarded-Host` (passed on by the proxy);
 *   - the public URL declared in `APP_ORIGIN` or, on Render, `RENDER_EXTERNAL_URL`.
 * A third-party site cannot forge these headers from the victim's browser, so the
 * protection still holds: an `Origin` from another site never matches them.
 */

type Env = Readonly<Record<string, string | undefined>>;

/** Normalizes "host[:port]" or a full URL to "host[:port]"; `null` if invalid. */
function hostOf(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  try {
    return new URL(text.includes('://') ? text : `http://${text}`).host;
  } catch {
    return null;
  }
}

function trustedHosts(req: Request, env: Env): Set<string> {
  const candidates = [
    req.url,
    req.headers.get('host'),
    req.headers.get('x-forwarded-host')?.split(',')[0],
    env.APP_ORIGIN,
    env.RENDER_EXTERNAL_URL,
  ];
  const hosts = new Set<string>();
  for (const candidate of candidates) {
    const host = hostOf(candidate);
    if (host) hosts.add(host);
  }
  return hosts;
}

/** Address people use to open the app, from the settings and never from the request. */
export function appOrigin(env: Env): string {
  const url = env.APP_ORIGIN?.trim() || env.RENDER_EXTERNAL_URL?.trim() || `http://localhost:${env.PORT || 3000}`;
  return new URL(url).origin;
}

/**
 * Whether the session cookie can be marked as secure. On a page opened over plain http, browsers drop
 * such a cookie: on a local network and, in Safari, even on localhost.
 */
export const secureCookie = (origin: string | null): boolean => !origin?.startsWith('http://');

export function isSameOrigin(req: Request, env: Env = process.env): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true; // browsers always send Origin on cross-site POSTs
  const originHost = hostOf(origin);
  return originHost !== null && trustedHosts(req, env).has(originHost);
}
