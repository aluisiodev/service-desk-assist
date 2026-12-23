import { describe, expect, it } from 'vitest';
import { isSameOrigin, secureCookie } from '@/server/origin';

const PUBLIC = 'https://service-desk-assist.onrender.com';

/** Request as Next sees it behind the proxy: internal URL, optional proxy headers. */
const post = (headers: Record<string, string>, url = 'http://localhost:10000/api/chat/messages') =>
  new Request(url, { method: 'POST', headers });

describe('origin check (CSRF)', () => {
  it('accepts a request without Origin (it does not come from a browser cross-site POST)', () => {
    expect(isSameOrigin(post({}), {})).toBe(true);
  });

  it('accepts when the Origin is the host of the URL itself (development)', () => {
    const req = post({ origin: 'http://localhost:3000' }, 'http://localhost:3000/api/chat/new');
    expect(isSameOrigin(req, {})).toBe(true);
  });

  it('behind a proxy: accepts the public Origin when the proxy passes on X-Forwarded-Host', () => {
    const req = post({ origin: PUBLIC, 'x-forwarded-host': 'service-desk-assist.onrender.com' });
    expect(isSameOrigin(req, {})).toBe(true);
  });

  it('uses only the first X-Forwarded-Host value', () => {
    const req = post({ origin: PUBLIC, 'x-forwarded-host': 'service-desk-assist.onrender.com, internal.local' });
    expect(isSameOrigin(req, {})).toBe(true);
    const trap = post({
      origin: 'https://internal.local',
      'x-forwarded-host': 'service-desk-assist.onrender.com, internal.local',
    });
    expect(isSameOrigin(trap, {})).toBe(false);
  });

  it('accepts the public URL declared in the environment (RENDER_EXTERNAL_URL or APP_ORIGIN)', () => {
    expect(isSameOrigin(post({ origin: PUBLIC }), { RENDER_EXTERNAL_URL: PUBLIC })).toBe(true);
    expect(isSameOrigin(post({ origin: PUBLIC }), { APP_ORIGIN: PUBLIC })).toBe(true);
  });

  it('refuses the Origin of another site, even with the proxy configured', () => {
    const req = post({
      origin: 'https://site-malicioso.example',
      'x-forwarded-host': 'service-desk-assist.onrender.com',
    });
    expect(isSameOrigin(req, { RENDER_EXTERNAL_URL: PUBLIC })).toBe(false);
  });

  it('refuses without a configured proxy when the Origin matches nothing known', () => {
    expect(isSameOrigin(post({ origin: PUBLIC }), {})).toBe(false);
  });

  it('refuses a malformed Origin and the literal "null"', () => {
    expect(isSameOrigin(post({ origin: 'not a url' }), {})).toBe(false);
    expect(isSameOrigin(post({ origin: 'null' }), {})).toBe(false);
  });
});

it('the session cookie is secure, except on a page opened over plain http', () => {
  expect(secureCookie(PUBLIC)).toBe(true);
  expect(secureCookie(null)).toBe(true);
  expect(secureCookie('http://localhost:3000')).toBe(false);
  expect(secureCookie('http://192.168.0.10:3000')).toBe(false);
});
