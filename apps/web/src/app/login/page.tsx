import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { BrandMark } from '@/components/brand-mark';
import { currentUser, homeFor } from '@/server/auth/session';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Entrar' };

/** Tela de login: apresentação à esquerda, formulário à direita. */
export default async function LoginPage() {
  const user = await currentUser();
  if (user) redirect(homeFor(user));

  return (
    <main className="flex min-h-screen bg-paper">
      <Showcase />
      <section className="flex min-h-screen flex-1 flex-col justify-between px-6 py-8 sm:px-14 sm:py-10">
        <div className="flex items-center justify-end gap-1.5 text-[13.5px]">
          <span className="text-ink-3">Ambiente de demonstração</span>
        </div>

        <div className="flex justify-center py-10">
          <div className="flex w-full max-w-[380px] flex-col gap-7">
            <div className="flex items-center gap-2.5 lg:hidden">
              <BrandMark className="size-6" />
              <span className="text-[17px] font-bold tracking-[-0.2px] text-ink">Deskmate</span>
            </div>
            <div className="flex flex-col gap-2">
              <h1 className="font-display text-[40px] leading-[1.1] tracking-[-0.8px] text-ink">Entrar</h1>
              <p className="text-[15.5px] leading-normal text-ink-3">
                Entre com o seu e-mail corporativo para falar com o suporte de TI.
              </p>
            </div>
            <LoginForm />
          </div>
        </div>

        <footer className="flex justify-between gap-4 text-[12.5px] text-ink-3">
          <span>© 2026 Deskmate · Service desk de TI</span>
          <span>Projeto de código aberto</span>
        </footer>
      </section>
    </main>
  );
}

function Showcase() {
  return (
    <aside className="hidden w-[800px] max-w-[55vw] shrink-0 flex-col justify-between bg-ink px-16 pb-12 pt-10 lg:flex">
      <div className="flex items-center gap-2.5">
        <BrandMark className="size-6" color="#FFFFFF" />
        <span className="text-[17px] font-bold tracking-[-0.2px] text-white">Deskmate</span>
      </div>

      <div className="flex flex-col gap-9">
        <div className="flex flex-col gap-[18px]">
          <p className="text-[13.5px] font-medium text-white/55">Agent de IA para service desk de TI</p>
          <h2 className="font-display text-[54px] leading-[1.04] tracking-[-1.2px] text-white">
            Suporte de TI que conversa, consulta e resolve.
          </h2>
          <p className="max-w-[520px] text-base leading-[1.55] text-white/65">
            Conte o problema com suas palavras. O Deskmate procura a solução na central de ajuda, acompanha seus
            chamados e passa o caso para um analista quando é preciso.
          </p>
        </div>

        {/* Exemplo ilustrativo de conversa. */}
        <div className="pl-24" aria-hidden="true">
          <div className="flex w-[500px] max-w-full flex-col gap-2.5 rounded-2xl border border-white/8 bg-white/[0.04] p-[18px]">
            <div className="flex justify-end">
              <p className="rounded-[12px_12px_4px_12px] bg-paper px-3.5 py-[9px] text-[13.5px] text-ink">
                A impressora do 3º andar não imprime desde cedo.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="flex gap-1.5 text-[12.5px]">
                <span className="font-semibold text-white/80">Deskmate</span>
                <span className="text-white/45">buscou na central de ajuda · preparou um chamado</span>
              </p>
              <p className="w-[380px] max-w-full rounded-[4px_12px_12px_12px] bg-white/8 px-3.5 py-2.5 text-[13.5px] leading-normal text-white">
                Não achei uma solução na central de ajuda. Preparei um chamado para você confirmar.
              </p>
              <p className="flex w-fit items-center gap-2 rounded-xl bg-paper px-3 py-[7px] text-[12.5px]">
                <span className="size-[7px] rounded-full bg-primary" />
                <span className="font-semibold text-ink">D-581</span>
                <span className="text-ink-3">Hardware · aguardando confirmação</span>
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Fatos das regras de atendimento do service desk. */}
      <dl className="grid grid-cols-3 border-t border-white/10 pt-6">
        {[
          { value: '24 h', label: 'plantão para chamados críticos', live: false },
          { value: '4 h', label: 'úteis de prazo para prioridade alta', live: false },
          { value: '8h–18h', label: 'analistas em dias úteis', live: true },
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
