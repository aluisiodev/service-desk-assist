import { beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from './helpers';

type Json = Record<string, any>;

let s: TestServer;
beforeAll(async () => {
  s = await createTestServer();
});

const search = async (q: string): Promise<Json[]> => {
  const res = await s.call(`/kb/search?q=${encodeURIComponent(q)}`);
  expect(res.status).toBe(200);
  return ((await res.json()) as Json).articles as Json[];
};

describe('help center', () => {
  it('finds the error 809 article from the employee message', async () => {
    const hits = await search("My laptop hasn't connected to the VPN since yesterday. It shows error 809.");
    expect(hits[0]?.id).toBe('kb-vpn-809');
  });

  it('answers questions about opening hours', async () => {
    const hits = await search('what are the service desk hours?');
    expect(hits[0]?.id).toBe('kb-hours');
  });

  it('finds the locked password article', async () => {
    const hits = await search('my network password is locked');
    expect(hits[0]?.id).toBe('kb-network-password');
  });

  it('returns nothing for non-IT topics', async () => {
    expect(await search('when are meal vouchers paid?')).toEqual([]);
  });

  it('fetches an article by id', async () => {
    const res = await s.call('/kb/articles/kb-wifi');
    expect(((await res.json()) as Json).article.title).toBe('Office Wi-Fi');
    expect((await s.call('/kb/articles/does-not-exist')).status).toBe(404);
  });
});

describe('employee directory', () => {
  it('finds by corporate email, case-insensitive', async () => {
    const res = await s.call('/employees/lookup?email=Ana.Souza@example.com');
    expect(((await res.json()) as Json).employee).toMatchObject({ id: 'emp-ana', role: 'employee' });
  });

  it('404 for an unknown email', async () => {
    expect((await s.call('/employees/lookup?email=nobody@example.com')).status).toBe(404);
  });

  it('employees only see their own profile', async () => {
    expect((await s.call('/employees/emp-bruno', { actor: 'emp-ana' })).status).toBe(403);
    expect((await s.call('/employees/emp-ana', { actor: 'emp-ana' })).status).toBe(200);
    expect((await s.call('/employees/emp-ana', { actor: 'ana-rafael' })).status).toBe(200);
  });
});
