import { container } from '@/server/container';

/** GET /api/integrations/workspace/report: open, overdue and critical tickets for the daily report. */
export async function GET(req: Request): Promise<Response> {
  return (await container()).workspace.report(req);
}
