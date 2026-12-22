import { createHash, timingSafeEqual } from 'node:crypto';
import {
  classifyPriority,
  CreateTicketInputSchema,
  isServiceAccount,
  PRIORITIES,
  TICKET_LIST_LIMIT,
  WORKSPACE_ACTOR_ID,
  type ArticleHit,
  type Priority,
  type TicketView,
} from '@sda/domain';
import { ServiceDeskError, type ServiceDeskClient } from '@sda/service-desk-client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { apiError, describeError, readJson } from '../api-error';
import type { RateLimiter } from '../limits/rate-limiter';

/**
 * Integração com o Google Workspace: o Apps Script chama estas rotas de servidor para
 * servidor. Não há sessão de navegador, então a autenticação é uma chave compartilhada
 * (`x-integration-key`), e o funcionário é encontrado pelo e-mail coletado no Forms.
 *
 * A lógica fica aqui, e não nos arquivos route.ts, para os testes chamarem direto, sem
 * subir o Next.
 */

export const INTEGRATION_KEY_HEADER = 'x-integration-key';
const IDEMPOTENCY_HEADER = 'idempotency-key';
/** O service desk aceita chaves de até 200 caracteres; sobra espaço para o prefixo e o sufixo. */
const MAX_IDEMPOTENCY_KEY = 150;

/** Reaproveita os limites do chamado (tamanhos, opções) para as duas portas de entrada não divergirem. */
const WorkspaceTicketSchema = CreateTicketInputSchema.pick({
  type: true,
  category: true,
  title: true,
  description: true,
  impact: true,
}).extend({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  blocksWork: z.boolean(),
  hasWorkaround: z.boolean(),
  sameDayCommitment: z.boolean(),
});

export interface WorkspaceTicketResult {
  readonly ticketId: string;
  readonly priority: Priority;
  /** Por que essa prioridade (frase curta, em português). */
  readonly reason: string;
  /** Prazo da primeira resposta (ISO). */
  readonly slaDue: string | null;
  readonly kbArticle?: Pick<ArticleHit, 'id' | 'title' | 'body'>;
}

/** Só o necessário para o relatório: sem descrição nem nome de quem abriu. */
export interface WorkspaceReportItem {
  readonly ticketId: string;
  readonly title: string;
  readonly priority: Priority;
  readonly status: TicketView['status'];
  readonly group: TicketView['assignedGroup'];
  readonly slaDue: string | null;
}

export interface WorkspaceReport {
  readonly generatedAt: string;
  readonly totals: {
    readonly open: number;
    readonly overdue: number;
    readonly critical: number;
    readonly byPriority: Record<Priority, number>;
  };
  readonly open: readonly WorkspaceReportItem[];
  readonly overdue: readonly WorkspaceReportItem[];
  readonly critical: readonly WorkspaceReportItem[];
  /** true se a lista bateu no máximo do service desk: pode haver mais chamados do que os contados. */
  readonly partial: boolean;
}

export interface WorkspaceApi {
  createTicket(req: Request): Promise<Response>;
  report(req: Request): Promise<Response>;
}

export interface WorkspaceDeps {
  /** Sem chave, a integração está desligada. */
  readonly integrationKey: string | undefined;
  readonly serviceDesk: Pick<ServiceDeskClient, 'findEmployeeByEmail' | 'forActor' | 'searchArticles'>;
  readonly rateLimit: RateLimiter;
  readonly clock?: () => Date;
}

/** Compara os hashes: tamanho sempre igual (exigência do timingSafeEqual) e tempo constante. */
function sameKey(provided: string, expected: string): boolean {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(provided), hash(expected));
}

const toReportItem = (t: TicketView): WorkspaceReportItem => ({
  ticketId: t.id,
  title: t.title,
  priority: t.priority,
  status: t.status,
  group: t.assignedGroup,
  slaDue: t.sla.dueAt,
});

const DuplicateDetailsSchema = z.object({ ticketId: z.string() });

export function createWorkspaceApi(deps: WorkspaceDeps): WorkspaceApi {
  const clock = deps.clock ?? (() => new Date());

  /** Chave, limite de uso e tradução de erros, iguais para todas as rotas da integração. */
  const guarded =
    (handler: (req: Request) => Promise<Response>) =>
    async (req: Request): Promise<Response> => {
      if (!deps.integrationKey) return apiError(404, 'not_found', 'Rota não encontrada.');
      const provided = req.headers.get(INTEGRATION_KEY_HEADER);
      if (!provided || !sameKey(provided, deps.integrationKey)) {
        return apiError(401, 'unauthorized', 'Chave de integração ausente ou inválida.');
      }
      // Existe uma chave só, então o limite "por chave" é um balde único.
      const limit = deps.rateLimit.hit('workspace');
      if (!limit.ok) {
        const res = apiError(429, 'rate_limited', `Muitos pedidos seguidos. Aguarde ${limit.retryAfterSec} s.`);
        res.headers.set('retry-after', String(limit.retryAfterSec));
        return res;
      }
      try {
        return await handler(req);
      } catch (err) {
        const e = describeError(err);
        return apiError(e.status, e.code, e.message);
      }
    };

  /** Sugestão é um extra: se a busca falhar, o chamado já aberto não pode virar erro. */
  async function suggestArticle(text: string): Promise<WorkspaceTicketResult['kbArticle']> {
    try {
      const [hit] = await deps.serviceDesk.searchArticles(text.slice(0, 500), 1);
      return hit ? { id: hit.id, title: hit.title, body: hit.body } : undefined;
    } catch (err) {
      console.warn('[workspace] busca na central de ajuda falhou; chamado criado sem sugestão', err);
      return undefined;
    }
  }

  return {
    createTicket: guarded(async (req) => {
      const requestKey = req.headers.get(IDEMPOTENCY_HEADER)?.trim();
      if (!requestKey || requestKey.length > MAX_IDEMPOTENCY_KEY) {
        return apiError(400, 'invalid_idempotency_key', 'Envie o cabeçalho Idempotency-Key (até 150 caracteres).');
      }
      const parsed = WorkspaceTicketSchema.safeParse(await readJson(req));
      if (!parsed.success) {
        const fields = parsed.error.issues.map((i) => i.path.join('.') || 'corpo');
        return apiError(400, 'validation_error', `Campos inválidos: ${[...new Set(fields)].join(', ')}.`);
      }
      const { email, blocksWork, hasWorkaround, sameDayCommitment, ...ticketInput } = parsed.data;

      const employee = await deps.serviceDesk.findEmployeeByEmail(email);
      if (!employee || isServiceAccount(employee)) {
        return apiError(404, 'employee_not_found', `Nenhum funcionário cadastrado com o e-mail ${email}.`);
      }

      // Regra determinística, sem LLM: o Forms já entrega os fatos em campos fechados.
      const decision = classifyPriority({
        type: ticketInput.type,
        impact: ticketInput.impact,
        blocksWork,
        hasWorkaround,
        sameDayCommitment,
      });

      // Prefixo próprio: a chave do Forms nunca coincide com a de um rascunho do chat.
      const key = `workspace:${requestKey}`;
      const desk = deps.serviceDesk.forActor(employee.id);
      let ticket: TicketView;
      try {
        ticket = await desk.createTicket(
          { ...ticketInput, priority: decision.priority, priorityReason: decision.reason, source: 'portal' },
          key,
        );
      } catch (err) {
        if (err instanceof ServiceDeskError && err.code === 'possible_duplicate') {
          const details = DuplicateDetailsSchema.safeParse(err.details);
          return apiError(409, 'possible_duplicate', err.message, details.success ? details.data : {});
        }
        throw err;
      }

      // Mesma regra do chat (Anexo A): crítico vai direto para o N2. Se falhar aqui, o erro sobe e o
      // script tenta de novo com a mesma chave: o chamado não duplica e só a transferência se repete.
      if (ticket.priority === 'critica') {
        await desk.transferTicket(
          ticket.id,
          { group: 'N2', summary: `Chamado crítico aberto pelo Google Forms. ${decision.reason}` },
          `${key}:n2`,
        );
      }

      const kbArticle = await suggestArticle(`${ticketInput.title} ${ticketInput.description}`);
      return NextResponse.json<WorkspaceTicketResult>(
        {
          ticketId: ticket.id,
          priority: ticket.priority,
          reason: decision.reason,
          slaDue: ticket.sla.dueAt,
          ...(kbArticle ? { kbArticle } : {}),
        },
        { status: 201 },
      );
    }),

    report: guarded(async () => {
      const tickets = await deps.serviceDesk.forActor(WORKSPACE_ACTOR_ID).listTickets({ status: 'open' });
      // Os que vencem primeiro no topo; prazo pausado (sem data) por último.
      const byDue = [...tickets].sort((a, b) => (a.sla.dueAt ?? '9999').localeCompare(b.sla.dueAt ?? '9999'));
      const overdue = byDue.filter((t) => t.sla.overdue);
      const critical = byDue.filter((t) => t.priority === 'critica');
      const byPriority = Object.fromEntries(
        PRIORITIES.map((p) => [p, tickets.filter((t) => t.priority === p).length]),
      ) as Record<Priority, number>;

      return NextResponse.json<WorkspaceReport>(
        {
          generatedAt: clock().toISOString(),
          totals: { open: tickets.length, overdue: overdue.length, critical: critical.length, byPriority },
          open: byDue.map(toReportItem),
          overdue: overdue.map(toReportItem),
          critical: critical.map(toReportItem),
          partial: tickets.length >= TICKET_LIST_LIMIT,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    }),
  };
}
