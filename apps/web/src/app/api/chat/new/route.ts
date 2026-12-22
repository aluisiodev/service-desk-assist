import { NextResponse } from 'next/server';
import { container } from '@/server/container';
import { withUser } from '@/server/http';

/** POST /api/chat/new: closes the current conversation and starts another. */
export const POST = withUser('employee', async (user) => {
  const { conversations } = await container();
  return NextResponse.json(await conversations.startNew(user));
});
