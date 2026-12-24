import { NextResponse } from 'next/server';
import { SaveReplyRequestSchema, type SavedReply } from '@/lib/console';
import { container } from '@/server/container';
import { readJson, withUser } from '@/server/http';

/** POST /api/console/conversations/:id/messages/:messageId/ticket: saves a reply already sent to a ticket. */
export const POST = withUser<{ params: Promise<{ id: string; messageId: string }> }>(
  'analyst',
  async (user, req, ctx) => {
    const { id, messageId } = await ctx.params;
    const { ticketId } = SaveReplyRequestSchema.parse(await readJson(req));
    const { console: consoleService } = await container();
    return NextResponse.json<SavedReply>(await consoleService.saveReply(user, id, messageId, ticketId));
  },
);
