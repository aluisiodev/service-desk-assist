import '@fontsource-variable/newsreader';
import '@fontsource-variable/schibsted-grotesk';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './globals.css';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { company } from '@/server/company';

/** Read on every request, so the same build serves any company. */
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return {
    title: { default: 'Service-desk assist', template: '%s · Service-desk assist' },
    description: `${company().name}'s IT service desk: your IT problem, solved in a conversation.`,
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en" data-time-zone={company().policy.timeZone}>
      <body>{children}</body>
    </html>
  );
}
