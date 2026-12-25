'use client';

import { Languages } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createContext, useContext, type ReactNode } from 'react';
import { LANGUAGE_COOKIE, translator, type Language, type Translator } from '@/lib/i18n';

const LanguageContext = createContext<Language>('en');

export function LanguageProvider({ language, children }: { language: Language; children: ReactNode }) {
  return <LanguageContext.Provider value={language}>{children}</LanguageContext.Provider>;
}

/** Texts of the screens in the language of this person. */
export const useTranslator = (): Translator => translator(useContext(LanguageContext));

const OTHER = {
  en: { language: 'pt', lang: 'pt-BR', name: 'Português' },
  pt: { language: 'en', lang: 'en', name: 'English' },
} as const;

const YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Changes the language of the screens and remembers it in this browser. Nothing typed is lost. */
export function LanguageSwitch({ className, compact = false }: { className: string; compact?: boolean }) {
  const router = useRouter();
  const other = OTHER[useTranslator().language];
  return (
    <button
      type="button"
      lang={other.lang}
      aria-label={compact ? other.name : undefined}
      onClick={() => {
        document.cookie = `${LANGUAGE_COOKIE}=${other.language}; path=/; max-age=${YEAR_SECONDS}; samesite=lax`;
        router.refresh();
      }}
      className={className}
    >
      <Languages className="size-4 text-ink-3" aria-hidden="true" />
      {!compact && other.name}
    </button>
  );
}
