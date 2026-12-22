import { container } from '@/server/container';

/** POST /api/integrations/workspace/tickets: o Apps Script abre um chamado a partir de uma resposta do Forms. */
export async function POST(req: Request): Promise<Response> {
  return (await container()).workspace.createTicket(req);
}
