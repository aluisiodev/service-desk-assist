'use client';

import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslator } from './language';

/** Top bar with a breadcrumb ("IT service desk › Support") and actions on the right. */
export function TopBar({ here, children }: { here: string; children?: ReactNode }) {
  const { t } = useTranslator();
  return (
    <header className="flex h-16 shrink-0 items-center gap-4 border-b border-rule px-5 sm:px-8">
      <nav aria-label={t('Breadcrumb')} className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px]">
        <span className="hidden text-ink-3 sm:inline">{t('IT service desk')}</span>
        <ChevronRight className="hidden size-3.5 text-ink-3 sm:block" aria-hidden="true" />
        <span className="font-semibold text-ink">{here}</span>
      </nav>
      {children}
    </header>
  );
}
