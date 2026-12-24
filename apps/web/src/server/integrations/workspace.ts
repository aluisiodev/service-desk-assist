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
import { ServiceDeskError, type TicketDesk } from '@sda/ticket-desk';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { apiError, describeError, readJson } from '../api-error';
import type { RateLimiter } from '../limits/rate-limiter';
import { logger, withRequestId } from '../log';
import { withoutSecrets } from '../privacy/secrets';

const log = logger('workspace');

/**
 * Google Workspace integration: Apps Script calls these routes server to server. There is
 * no browser session, so authentication uses a shared key (`x-integration-key`), and the
 * employee is found by the email collected in the form.
 *
 * The logic lives here, and not in the route.ts files, so the tests can call it directly, without
 * starting Next.
 */

export const INTEGRATION_KEY_HEADER = 'x-integration-key';
const IDEMPOTENCY_HEADER = 'idempotency-key';
/** The service desk accepts keys of up to 200 characters; this leaves room for the prefix and the suffix. */
const MAX_IDEMPOTENCY_KEY = 150;

/** Reuses the ticket limits (sizes, options) so the two entry points do not drift apart. */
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
  /** Why this priority (short sentence). */
  readonly reason: string;
  /** Deadline for the first reply (ISO). */
  readonly slaDue: string | null;
  readonly kbArticle?: Pick<ArticleHit, 'id' | 'title' | 'body'>;
}

/** Only what the report needs: no description and no name of who opened it. */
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
  /** true if the list hit the service desk maximum: there may be more tickets than the ones counted. */
  readonly partial: boolean;
}

export interface WorkspaceApi {
  createTicket(req: Request): Promise<Response>;
  report(req: Request): Promise<Response>;
}

export interface WorkspaceDeps {
  /** Without a key, the integration is off. */
  readonly integrationKey: string | undefined;
  readonly serviceDesk: Pick<TicketDesk, 'findEmployeeByEmail' | 'forActor' | 'searchArticles'>;
  readonly rateLimit: RateLimiter;
  readonly clock?: () => Date;
}

/** Compares hashes: always the same size (required by timingSafeEqual) and constant time. */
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

  /** Key, usage limit and error translation, the same for every integration route. */
  const guarded =
    (handler: (req: Request) => Promise<Response>) =>
    (req: Request): Promise<Response> =>
      withRequestId(async () => {
        if (!deps.integrationKey) return apiError(404, 'not_found', 'Route not found.');
        const provided = req.headers.get(INTEGRATION_KEY_HEADER);
        if (!provided || !sameKey(provided, deps.integrationKey)) {
          return apiError(401, 'unauthorized', 'Missing or invalid integration key.');
        }
        // There is a single key, so the "per key" limit is a single bucket.
        const limit = deps.rateLimit.hit('workspace');
        if (!limit.ok) {
          const res = apiError(429, 'rate_limited', `Too many requests in a row. Wait ${limit.retryAfterSec} s.`);
          res.headers.set('retry-after', String(limit.retryAfterSec));
          return res;
        }
        try {
          return await handler(req);
        } catch (err) {
          const e = describeError(err);
          return apiError(e.status, e.code, e.message);
        }
      });

  /** The suggestion is a bonus: if the search fails, a ticket that was already opened cannot become an error. */
  async function suggestArticle(text: string): Promise<WorkspaceTicketResult['kbArticle']> {
    try {
      const [hit] = await deps.serviceDesk.searchArticles(text.slice(0, 500), 1);
      return hit ? { id: hit.id, title: hit.title, body: hit.body } : undefined;
    } catch (err) {
      log.warn('help center search failed; ticket created without a suggestion', {}, err);
      return undefined;
    }
  }

  return {
    createTicket: guarded(async (req) => {
      const requestKey = req.headers.get(IDEMPOTENCY_HEADER)?.trim();
      if (!requestKey || requestKey.length > MAX_IDEMPOTENCY_KEY) {
        return apiError(400, 'invalid_idempotency_key', 'Send the Idempotency-Key header (up to 150 characters).');
      }
      const parsed = WorkspaceTicketSchema.safeParse(await readJson(req));
      if (!parsed.success) {
        const fields = parsed.error.issues.map((i) => i.path.join('.') || 'body');
        return apiError(400, 'validation_error', `Invalid fields: ${[...new Set(fields)].join(', ')}.`);
      }
      const { email, blocksWork, hasWorkaround, sameDayCommitment, ...ticketInput } = parsed.data;

      const employee = await deps.serviceDesk.findEmployeeByEmail(email);
      if (!employee || isServiceAccount(employee)) {
        return apiError(404, 'employee_not_found', `No employee registered with the email ${email}.`);
      }

      // Deterministic rule, no LLM: the form already delivers the facts in closed fields.
      const decision = classifyPriority({
        type: ticketInput.type,
        impact: ticketInput.impact,
        blocksWork,
        hasWorkaround,
        sameDayCommitment,
      });

      // Own prefix: the form key never collides with the key of a chat draft.
      const key = `workspace:${requestKey}`;
      const desk = deps.serviceDesk.forActor(employee.id);
      let ticket: TicketView;
      try {
        ticket = await desk.createTicket(
          {
            ...ticketInput,
            title: withoutSecrets(ticketInput.title),
            description: withoutSecrets(ticketInput.description),
            priority: decision.priority,
            priorityReason: decision.reason,
            source: 'portal',
          },
          key,
        );
      } catch (err) {
        if (err instanceof ServiceDeskError && err.code === 'possible_duplicate') {
          const details = DuplicateDetailsSchema.safeParse(err.details);
          return apiError(409, 'possible_duplicate', err.message, details.success ? details.data : {});
        }
        throw err;
      }

      // Same rule as the chat: critical goes straight to N2. If it fails here, the error goes up and
      // the script retries with the same key: the ticket is not duplicated and only the transfer is repeated.
      if (ticket.priority === 'critical') {
        await desk.transferTicket(
          ticket.id,
          { group: 'N2', summary: `Critical ticket opened from Google Forms. ${decision.reason}` },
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
      // The ones due first at the top; paused clock (no date) last.
      const byDue = [...tickets].sort((a, b) => (a.sla.dueAt ?? '9999').localeCompare(b.sla.dueAt ?? '9999'));
      const overdue = byDue.filter((t) => t.sla.overdue);
      const critical = byDue.filter((t) => t.priority === 'critical');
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
