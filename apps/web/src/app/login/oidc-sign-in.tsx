'use client';

import { ArrowRight } from 'lucide-react';
import { useTranslator } from '@/components/language';
import type { ScreenLabel } from '@/lib/i18n';
import type { SignInProblem } from '@/server/auth/oidc';

const TEXTS = {
  cancelled: 'You canceled the sign-in. Try again when you are ready.',
  expired: 'That sign-in took too long or was started in another window. Try again.',
  failed: 'We could not confirm your account. Try again; if it keeps happening, tell the support team.',
  unverified_email: 'We could not confirm that this email belongs to you. Use the account your company gave you.',
  not_registered:
    'This account is not registered in the service desk. Try another one or ask the support team for access.',
  directory_unavailable: 'The service desk is unavailable right now. Try again shortly.',
} as const satisfies Record<SignInProblem, ScreenLabel>;

/** Real sign-in: the password is typed at the provider, never here. */
export function OidcSignIn({ provider, problem }: { provider: string; problem: SignInProblem | undefined }) {
  const { t } = useTranslator();
  return (
    <div className="flex flex-col gap-7">
      {problem && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-text">
          {t(TEXTS[problem])}
        </p>
      )}
      {/* Not a <Link>: it leaves the app, and Next must not load it in advance. */}
      <a
        href="/api/auth/login"
        className="flex h-11 items-center justify-center gap-2 rounded-lg bg-cta text-[15.5px] font-semibold text-white shadow-cta transition-colors hover:bg-cta-hover"
      >
        {t('Continue with {provider}', { provider })} <ArrowRight className="size-4" aria-hidden="true" />
      </a>
      <p className="border-t border-rule pt-4 text-[12.5px] leading-normal text-ink-3">
        {t('Your password is never typed here. For your safety, you sign in again after 12 hours.')}
      </p>
    </div>
  );
}
