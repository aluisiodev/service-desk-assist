import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { syncPeople } from '../src/people';
import { createTestServer, RAFAEL, vpnTicket } from './helpers';

const people = (value: string) => loadConfig({ SERVICE_DESK_PEOPLE: value }).people;

describe('SERVICE_DESK_PEOPLE', () => {
  it('reads names, emails and roles', () => {
    expect(people('')).toEqual([]);
    expect(
      people(' Maria Lopes <Maria@Acme.com>; Rui Dias <rui@acme.com> analyst n2;Eva <eva@acme.com> analyst; '),
    ).toMatchObject([
      { name: 'Maria Lopes', email: 'maria@acme.com', role: 'employee', supportGroup: null },
      { name: 'Rui Dias', email: 'rui@acme.com', role: 'analyst', supportGroup: 'N2' },
      { name: 'Eva', email: 'eva@acme.com', role: 'analyst', supportGroup: 'N1' },
    ]);
  });

  it.each(['maria@acme.com', 'Maria <maria>', 'Maria <maria@acme.com> admin', 'Rui <rui@acme.com> N2'])(
    'refuses %j',
    (value) => expect(() => people(value)).toThrow('SERVICE_DESK_PEOPLE'),
  );

  it('adds, changes and removes access, keeping the tickets and the sample people', async () => {
    const { db, call } = await createTestServer();
    const find = async (email: string) => {
      const res = await call(`/employees/lookup?email=${email}`);
      return res.ok ? ((await res.json()) as { employee: { id: string; role: string } }).employee : null;
    };
    const list = 'Maria <maria@acme.com>; Rui <rui@acme.com> analyst N2';
    await syncPeople(db, people(list));
    await syncPeople(db, people(list));
    const maria = (await find('maria@acme.com'))!;
    expect(await find('rui@acme.com')).toMatchObject({ role: 'analyst' });
    const headers = { 'idempotency-key': 'people-1' };
    const { ticket } = (await (await call('/tickets', { actor: maria.id, body: vpnTicket, headers })).json()) as {
      ticket: { id: string };
    };

    await syncPeople(db, people('Rui <rui@acme.com>'));
    expect(await find('maria@acme.com')).toBeNull();
    expect(await find('rui@acme.com')).toMatchObject({ role: 'employee' });
    expect(await find('ana.souza@example.com')).toMatchObject({ id: 'emp-ana' });
    expect((await call(`/tickets/${ticket.id}`, { actor: RAFAEL })).status).toBe(200);

    await syncPeople(db, people(list));
    expect(await find('maria@acme.com')).toEqual(maria);
  });
});
