import type { Metadata } from 'next';
import { ChatView } from '@/components/chat/chat-view';
import { requireUser } from '@/server/auth/session';
import { container } from '@/server/container';

export const metadata: Metadata = { title: 'Support' };

/** Screens 2 and 3: the employee's conversation with Service-desk assist. Resumes the open conversation. */
export default async function AttendancePage() {
  const user = await requireUser('employee');
  const { conversations, responder } = await container();
  const snapshot = await conversations.snapshotFor(user);
  return <ChatView initial={snapshot} engine={responder.name} />;
}
