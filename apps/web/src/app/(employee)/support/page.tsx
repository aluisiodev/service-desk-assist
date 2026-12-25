import type { Metadata } from 'next';
import { ChatView } from '@/components/chat/chat-view';
import { requireUser } from '@/server/auth/session';
import { container } from '@/server/container';
import { env } from '@/server/env';
import { requestTranslator } from '@/server/language';

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await requestTranslator()).t('Support'),
});

/** The employee's conversation with Service-desk assist. Resumes the open conversation. */
export default async function AttendancePage() {
  const user = await requireUser('employee');
  const { conversations, responder, aiNames } = await container();
  const snapshot = await conversations.snapshotFor(user);
  return (
    <ChatView initial={snapshot} engine={responder.name} aiNames={aiNames} privacyUrl={env().PRIVACY_URL ?? null} />
  );
}
