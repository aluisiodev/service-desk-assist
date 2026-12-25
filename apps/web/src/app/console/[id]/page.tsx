import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ConsoleView } from '@/components/console/console-view';
import { requireUser } from '@/server/auth/session';
import { container } from '@/server/container';
import { requestTranslator } from '@/server/language';
import { ConversationError } from '@/server/conversations/errors';

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await requestTranslator()).t('Analyst console'),
});

/** A conversation open in the console (direct link, e.g. /console/c_…). */
export default async function ConsoleConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser('analyst');
  const { id } = await params;
  const { console: consoleService } = await container();
  const [{ items }, snapshot] = await Promise.all([
    consoleService.queue(),
    consoleService.snapshot(id).catch((err: unknown) => {
      if (err instanceof ConversationError && err.code === 'not_found') return null;
      throw err;
    }),
  ]);
  if (!snapshot) notFound();
  return (
    <ConsoleView
      initialItems={items}
      initialSnapshot={snapshot}
      viewer={{ id: user.employeeId, name: user.name, group: user.supportGroup }}
      serverNow={new Date().toISOString()}
    />
  );
}
