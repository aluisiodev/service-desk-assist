import type { SlaRule } from '@sda/domain';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { BrandMark } from '@/components/brand-mark';
import { LanguageSwitch } from '@/components/language';
import { company, describeHour } from '@/server/company';
import { env, providerName } from '@/server/env';
import { requestTranslator } from '@/server/language';
import { SIGN_IN_PROBLEMS } from '@/server/auth/oidc';
import { currentUser, homeFor } from '@/server/auth/session';
import { LoginForm } from './login-form';
import { OidcSignIn } from './oidc-sign-in';

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await requestTranslator()).t('Sign in'),
});

/** Sign-in: introduction on the left, form on the right. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ problem?: string | string[] }> }) {
  const user = await currentUser();
  if (user) redirect(homeFor(user));
  const { name, supportPhone } = company();
  const e = env();
  const { problem } = await searchParams;
  const { t } = await requestTranslator();

  return (
    <main className="flex min-h-screen bg-paper">
      <Showcase />
      <section className="flex min-h-screen flex-1 flex-col justify-between px-6 py-8 sm:px-14 sm:py-10">
        <div className="flex flex-wrap items-center justify-end gap-1.5 text-[13.5px]">
          {supportPhone && (
            <>
              <span className="text-ink-3">{t('Trouble signing in?')}</span>
              <a
                href={`tel:${supportPhone.replace(/[^\d+]/g, '')}`}
                className="font-semibold text-primary-text hover:underline"
              >
                {t('Call {phone}', { phone: supportPhone })}
              </a>
            </>
          )}
          <LanguageSwitch className="ml-3 flex h-8 items-center gap-1.5 rounded-lg px-2 font-medium text-ink-2 hover:bg-desk" />
        </div>

        <div className="flex justify-center py-10">
          <div className="flex w-full max-w-[380px] flex-col gap-7">
            <div className="flex items-center gap-2.5 lg:hidden">
              <BrandMark className="size-6" />
              <span className="text-[17px] font-bold tracking-[-0.2px] text-ink">Service-desk assist</span>
            </div>
            <div className="flex flex-col gap-2">
              <h1 className="font-display text-[40px] leading-[1.1] tracking-[-0.8px] text-ink">{t('Sign in')}</h1>
              <p className="text-[15.5px] leading-normal text-ink-3">
                {e.SIGN_IN === 'oidc'
                  ? t('Use the account you already have at {company}.', { company: name })
                  : t('This is a demonstration sign-in: it does not check the password, so do not type a real one.')}
              </p>
            </div>
            {e.SIGN_IN === 'oidc' ? (
              <OidcSignIn provider={providerName(e)} problem={SIGN_IN_PROBLEMS.find((p) => p === problem)} />
            ) : (
              <LoginForm sampleData={e.TICKET_SYSTEM === 'builtin'} />
            )}
          </div>
        </div>

        <footer className="flex justify-between gap-4 text-[12.5px] text-ink-3">
          <span>
            © {new Date().getFullYear()} {name} · {t('IT service desk')}
          </span>
          {e.PRIVACY_URL && (
            <a href={e.PRIVACY_URL} target="_blank" rel="noreferrer" className="hover:underline">
              {t('Privacy and data use')}
            </a>
          )}
        </footer>
      </section>
    </main>
  );
}

/** "4 business hours" → "4 h" */
const short = ({ label }: SlaRule) =>
  label.replace(/ (business )?(minute|hour|day)s?$/, (_, __, unit: string) => ` ${unit[0]}`);

async function Showcase() {
  const { t, say } = await requestTranslator();
  const { name, policy } = company();
  const { critical, high } = policy.sla;
  const hour = (h: number) => describeHour(h).replace(':00', '');
  return (
    <aside className="hidden w-[800px] max-w-[55vw] shrink-0 flex-col justify-between bg-ink px-16 pb-12 pt-10 lg:flex">
      <div className="flex items-center gap-2.5">
        <BrandMark className="size-6" color="#FFFFFF" />
        <span className="text-[17px] font-bold tracking-[-0.2px] text-white">Service-desk assist</span>
      </div>

      <div className="flex flex-col gap-9">
        <div className="flex flex-col gap-[18px]">
          <p className="text-[13.5px] font-medium text-white/55">{t('{company} IT service desk', { company: name })}</p>
          <h2 className="font-display text-[54px] leading-[1.04] tracking-[-1.2px] text-white">
            {t('Your IT problem, solved in a conversation.')}
          </h2>
          <p className="max-w-[520px] text-base leading-[1.55] text-white/65">
            {t(
              'Describe what is going on. The assistant checks your tickets, searches the help center and calls an analyst when needed.',
            )}
          </p>
        </div>

        {/* Illustrative conversation. */}
        <div className="pl-24" aria-hidden="true">
          <div className="flex w-[500px] max-w-full flex-col gap-2.5 rounded-2xl border border-white/8 bg-white/[0.04] p-[18px]">
            <div className="flex justify-end">
              <p className="rounded-[12px_12px_4px_12px] bg-paper px-3.5 py-[9px] text-[13.5px] text-ink">
                {t("My laptop won't connect to the VPN. Error 809.")}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="flex gap-1.5 text-[12.5px]">
                <span className="font-semibold text-white/80">Service-desk assist</span>
                <span className="text-white/45">
                  {say('checked your tickets')} · {say('created a ticket')}
                </span>
              </p>
              <p className="w-[380px] max-w-full rounded-[4px_12px_12px_12px] bg-white/8 px-3.5 py-2.5 text-[13.5px] leading-normal text-white">
                {t('Done: I opened the ticket with high priority. An analyst will talk to you within {deadline}.', {
                  deadline: say(high.label),
                })}
              </p>
              <p className="flex w-fit items-center gap-2 rounded-xl bg-paper px-3 py-[7px] text-[12.5px]">
                <span className="size-[7px] rounded-full bg-warning" />
                <span className="font-semibold text-ink">INC-20517</span>
                <span className="text-ink-3">
                  {say('Network and VPN')} · {say('High')} · {t('within {deadline}', { deadline: short(high) })}
                </span>
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Facts from the service desk rules. */}
      <dl className="grid grid-cols-3 border-t border-white/10 pt-6">
        {[
          critical.clock === 'calendar'
            ? { value: '24 h', label: t('on-call support for critical tickets'), live: false }
            : { value: short(critical), label: t('deadline for critical tickets'), live: false },
          {
            value: short(high),
            label:
              high.clock === 'business'
                ? t('working time deadline for high priority')
                : t('deadline for high priority'),
            live: false,
          },
          {
            value: `${hour(policy.startHour)}–${hour(policy.endHour)} h`,
            label: t('analysts on working days'),
            live: true,
          },
        ].map((s, i) => (
          <div key={s.label} className={`flex flex-col gap-1.5 ${i > 0 ? 'border-l border-white/10 pl-6' : ''}`}>
            <dt className="order-2 text-[13.5px] text-white/55">{s.label}</dt>
            <dd className="flex items-center gap-2 font-display text-[34px] tracking-[-0.6px] text-white">
              {s.value}
              {s.live && <span className="size-2 rounded-full bg-success" />}
            </dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
