import 'server-only';
import { createServiceDeskClient, type ServiceDeskClient } from '@sda/service-desk-client';
import { buildResponder } from './agent/build-responder';
import { ConsoleService } from './console/service';
import type { AgentResponder, ServiceDeskAccess } from './agent/types';
import { SessionRepository } from './auth/sessions';
import { ConversationRepository } from './conversations/repository';
import { ConversationService } from './conversations/service';
import { openAppDatabase } from './db/open';
import { DraftRepository } from './drafts/repository';
import { DraftService } from './drafts/service';
import { env } from './env';
import { createWorkspaceApi, type WorkspaceApi } from './integrations/workspace';
import { AiBudget } from './limits/ai-budget';
import { RateLimiter } from './limits/rate-limiter';

export interface Container {
  readonly sessions: SessionRepository;
  readonly conversations: ConversationService;
  /** Analyst console (queue, conversation, actions). */
  readonly console: ConsoleService;
  readonly conversationRepo: ConversationRepository;
  readonly serviceDesk: ServiceDeskClient;
  readonly serviceDeskAccess: ServiceDeskAccess;
  readonly responder: AgentResponder;
  /** Messages per minute per employee to the assistant (protects the AI quota). */
  readonly chatRateLimit: RateLimiter;
  /** Routes called by Google Apps Script (no browser session; authenticated by key). */
  readonly workspace: WorkspaceApi;
}

/**
 * Builds the dependencies once per process. It lives in globalThis to survive the
 * `next dev` hot reload without opening new connections on every edit.
 */
const holder = globalThis as typeof globalThis & { __appContainer?: Promise<Container> };

async function build(): Promise<Container> {
  const e = env();
  const db = await openAppDatabase(e.APP_DATABASE_URL, e.APP_DATABASE_AUTH_TOKEN);
  const clientOptions = { baseUrl: e.SERVICE_DESK_URL, apiKey: e.SERVICE_DESK_API_KEY } as const;
  const serviceDesk = createServiceDeskClient(clientOptions);

  const serviceDeskAccess: ServiceDeskAccess = {
    // One client per reply, to record in the trace the extra attempts of that reply.
    forActor: (employeeId, opts) =>
      createServiceDeskClient({ ...clientOptions, ...(opts?.onRetry ? { onRetry: opts.onRetry } : {}) }).forActor(
        employeeId,
        { viaAgent: true },
      ),
    searchArticles: (q, limit) => serviceDesk.searchArticles(q, limit),
  };

  const conversationRepo = new ConversationRepository(db);
  const drafts = new DraftService(new DraftRepository(db), conversationRepo);

  const { responder, chain } = buildResponder(
    {
      provider: e.LLM_PROVIDER,
      fallbackProvider: e.LLM_FALLBACK_PROVIDER,
      googleModel: e.LLM_GOOGLE_MODEL,
      groqModel: e.LLM_GROQ_MODEL,
      hasGoogleKey: Boolean(e.GOOGLE_GENERATIVE_AI_API_KEY ?? e.GOOGLE_API_KEY),
      hasGroqKey: Boolean(e.GROQ_API_KEY),
    },
    { serviceDesk: serviceDeskAccess, drafts },
    new AiBudget(db, e.AI_DAILY_CALL_LIMIT),
  );
  console.log(`[agent] who replies, in order: ${chain.join(' → ')}`);
  console.log(
    `[limits] ${e.CHAT_RATE_LIMIT_PER_MINUTE || 'unlimited'} messages/min per employee · ` +
      `${e.AI_DAILY_CALL_LIMIT || 'unlimited'} AI replies/day`,
  );

  const conversations = new ConversationService({
    repo: conversationRepo,
    responder,
    serviceDesk: serviceDeskAccess,
    drafts,
  });

  return {
    sessions: new SessionRepository(db),
    conversationRepo,
    conversations,
    console: new ConsoleService({ repo: conversationRepo, conversations, serviceDesk }),
    serviceDesk,
    serviceDeskAccess,
    responder,
    chatRateLimit: new RateLimiter(e.CHAT_RATE_LIMIT_PER_MINUTE),
    workspace: createWorkspaceApi({
      integrationKey: e.WORKSPACE_INTEGRATION_KEY,
      serviceDesk,
      rateLimit: new RateLimiter(e.WORKSPACE_RATE_LIMIT_PER_MINUTE),
    }),
  };
}

export function container(): Promise<Container> {
  holder.__appContainer ??= build().catch((err: unknown) => {
    holder.__appContainer = undefined;
    throw err;
  });
  return holder.__appContainer;
}
