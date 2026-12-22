import { createBuiltInDesk } from '@sda/service-desk-client';
import { describeConnector } from '@sda/ticket-desk/contract-tests';
import { ANA, BRUNO, API_KEY, createTestServer, NOW, RAFAEL } from './helpers';

describeConnector('built-in service desk', async () => {
  const server = await createTestServer();
  return {
    ...createBuiltInDesk({
      baseUrl: 'http://service-desk.test',
      apiKey: API_KEY,
      fetch: ((input, init) => Promise.resolve(server.app.request(String(input), init))) as typeof fetch,
    }),
    employee: { id: ANA, email: 'ana.souza@example.com' },
    colleague: { id: BRUNO },
    analyst: { id: RAFAEL },
    now: NOW,
  };
});
