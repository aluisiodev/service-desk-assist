import 'server-only';
import { createTicketDesk, type TicketDesk } from '@sda/ticket-desk';
import { buildResponder } from './agent/build-responder';
import { llmSettingsFrom } from './agent/llm/providers';
import { company } from './company';
import { ConsoleService } from './console/service';
import { agentAccess, type AgentResponder, type ServiceDeskAccess } from './agent/types';
import { AccessCheck } from './auth/access-check';
import { OidcSignIn } from './auth/oidc';
import { SessionRepository } from './auth/sessions';
import { ConversationRepository } from './conversations/repository';
import { ConversationService } from './conversations/service';
import { openAppDatabase } from './db/open';
import { DraftRepository } from './drafts/repository';
import { DraftService } from './drafts/service';
import { env, oidcSettingsFrom } from './env';
import { createWorkspaceApi, type WorkspaceApi } from './integrations/workspace';
import { startJobs } from './jobs';
import { logger } from './log';
import { AiBudget } from './limits/ai-budget';
import { RateLimiter } from './limits/rate-limiter';
import { PeopleData } from './privacy/people-data';
import { OperationLogRepository } from './tickets/operation-log';
import { ticketSystemFrom } from './tickets/ticket-system';

export interface Container {
  /** Fails if the app database does not answer. */
  readonly ping: () => Promise<void>;
  readonly sessions: SessionRepository;
  /** Only with the real sign-in (SIGN_IN=oidc). */
  readonly oidc: OidcSignIn | undefined;
  readonly accessCheck: AccessCheck | undefined;
  readonly conversations: ConversationService;
  /** Analyst console (queue, conversation, actions). */
  readonly console: ConsoleService;
  readonly conversationRepo: ConversationRepository;
  readonly serviceDesk: TicketDesk;
  readonly serviceDeskAccess: ServiceDeskAccess;
  readonly responder: AgentResponder;
  /** AI services that receive what the employee writes. Empty in basic mode. */
  readonly aiNames: readonly string[];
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
  const serviceDesk = createTicketDesk({
    ...ticketSystemFrom(e, company().policy.timeZone),
    operations: new OperationLogRepository(db),
    policy: company().policy,
  });
  logger('tickets').info(`connected to: ${serviceDesk.name}`);
  const serviceDeskAccess = agentAccess(serviceDesk);

  const oidcSettings = oidcSettingsFrom(e, process.env);
  const findEmployeeByEmail = (email: string) => serviceDesk.findEmployeeByEmail(email);
  logger('sign-in').info(oidcSettings ? `OpenID Connect: ${oidcSettings.issuer}` : 'demo: accepts any password');

  const conversationRepo = new ConversationRepository(db);
  const drafts = new DraftService(new DraftRepository(db), conversationRepo);

  const { responder, chain, aiNames } = buildResponder(
    {
      provider: e.LLM_PROVIDER,
      fallbackProvider: e.LLM_FALLBACK_PROVIDER,
      llm: llmSettingsFrom(process.env),
    },
    { serviceDesk: serviceDeskAccess, drafts },
    new AiBudget(db, e.AI_DAILY_CALL_LIMIT),
  );
  logger('agent').info(`who replies, in order: ${chain.join(' → ')}`);
  logger('limits').info(
    `${e.CHAT_RATE_LIMIT_PER_MINUTE || 'unlimited'} messages/min per employee · ` +
      `${e.AI_DAILY_CALL_LIMIT || 'unlimited'} AI replies/day`,
  );

  const conversations = new ConversationService({
    repo: conversationRepo,
    responder,
    serviceDesk: serviceDeskAccess,
    drafts,
  });

  const peopleData = new PeopleData(db);
  startJobs([
    {
      name: 'deleting old conversations',
      everyMs: 60 * 60_000,
      run: async () => {
        const deleted = await peopleData.deleteOld(e.RETENTION_DAYS, new Date());
        if (deleted > 0) logger('privacy').info('deleted old conversations', { conversations: deleted });
      },
    },
    { name: 'finishing interrupted confirmations', everyMs: 60_000, run: () => conversations.resumeConfirmations() },
  ]);

  return {
    ping: async () => void (await db.execute('SELECT 1')),
    sessions: new SessionRepository(db, oidcSettings ? 'oidc:' : ''),
    oidc: oidcSettings && new OidcSignIn(oidcSettings, findEmployeeByEmail),
    accessCheck: oidcSettings && new AccessCheck(findEmployeeByEmail),
    conversationRepo,
    conversations,
    console: new ConsoleService({ repo: conversationRepo, conversations, serviceDesk }),
    serviceDesk,
    serviceDeskAccess,
    responder,
    aiNames,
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
