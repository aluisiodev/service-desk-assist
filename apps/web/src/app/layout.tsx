import '@fontsource-variable/newsreader';
import '@fontsource-variable/schibsted-grotesk';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './globals.css';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { LanguageProvider } from '@/components/language';
import { HTML_LANG } from '@/lib/i18n';
import { company } from '@/server/company';
import { requestLanguage, requestTranslator } from '@/server/language';

/** Read on every request, so the same build serves any company. */
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const { t } = await requestTranslator();
  return {
    title: { default: 'Service-desk assist', template: '%s · Service-desk assist' },
    description: t("{company}'s IT service desk: your IT problem, solved in a conversation.", {
      company: company().name,
    }),
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  const language = await requestLanguage();
  return (
    <html lang={HTML_LANG[language]} data-time-zone={company().policy.timeZone}>
      <body>
        <LanguageProvider language={language}>{children}</LanguageProvider>
      </body>
    </html>
  );
}
