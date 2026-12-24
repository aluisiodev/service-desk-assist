import { NextResponse } from 'next/server';
import { AnalystMessageInputSchema, type AnalystReply } from '@/lib/console';
import { container } from '@/server/container';
import { readJson, withUser } from '@/server/http';

/** POST /api/console/conversations/:id/messages: the analyst's reply to the employee, also saved to a ticket. */
export const POST = withUser<{ params: Promise<{ id: string }> }>('analyst', async (user, req, ctx) => {
  const { id } = await ctx.params;
  const { text, ticketId } = AnalystMessageInputSchema.parse(await readJson(req));
  const { console: consoleService } = await container();
  return NextResponse.json<AnalystReply>(await consoleService.reply(user, id, text, ticketId));
});
