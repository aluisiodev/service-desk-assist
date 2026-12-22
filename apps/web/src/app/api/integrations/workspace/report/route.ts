import { container } from '@/server/container';

/** GET /api/integrations/workspace/report: chamados abertos, vencidos e críticos para o relatório diário. */
export async function GET(req: Request): Promise<Response> {
  return (await container()).workspace.report(req);
}
