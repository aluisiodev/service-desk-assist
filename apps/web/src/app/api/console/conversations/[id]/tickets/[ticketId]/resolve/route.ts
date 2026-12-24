import { NextResponse } from 'next/server';
import { ResolveTicketRequestSchema, type ConsoleSnapshot } from '@/lib/console';
import { container } from '@/server/container';
import { readJson, withUser } from '@/server/http';

/** POST /api/console/conversations/:id/tickets/:ticketId/resolve: marks a ticket of the employee as resolved. */
export const POST = withUser<{ params: Promise<{ id: string; ticketId: string }> }>(
  'analyst',
  async (user, req, ctx) => {
    const { id, ticketId } = await ctx.params;
    const input = ResolveTicketRequestSchema.parse(await readJson(req));
    const { console: consoleService } = await container();
    return NextResponse.json<ConsoleSnapshot>(await consoleService.resolveTicket(user, id, ticketId, input));
  },
);
