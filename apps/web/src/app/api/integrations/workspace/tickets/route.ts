import { container } from '@/server/container';

/** POST /api/integrations/workspace/tickets: Apps Script opens a ticket from a form response. */
export async function POST(req: Request): Promise<Response> {
  return (await container()).workspace.createTicket(req);
}
