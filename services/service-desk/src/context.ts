import type { Client } from '@libsql/client';
import type { BusinessCalendar, Employee } from '@sda/domain';
import { ArticleRepository } from './repositories/articles';
import { EmployeeRepository } from './repositories/employees';
import { IdempotencyRepository } from './repositories/idempotency';
import { TicketRepository } from './repositories/tickets';

export interface ChaosOptions {
  /** Chance (0–1) that a request starts an outage. */
  readonly failureRate: number;
  /** Outage duration, in ms. */
  readonly outageMs: number;
  /** Maximum added latency, in ms. */
  readonly latencyMs: number;
  readonly random?: () => number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface AppDeps {
  readonly db: Client;
  readonly apiKey: string;
  readonly chaos: ChaosOptions;
  /** Injectable clock for deadline tests. */
  readonly clock?: () => Date;
  readonly calendar?: BusinessCalendar;
}

export interface Repositories {
  readonly employees: EmployeeRepository;
  readonly tickets: TicketRepository;
  readonly articles: ArticleRepository;
  readonly idempotency: IdempotencyRepository;
}

export function createRepositories(db: Client): Repositories {
  return {
    employees: new EmployeeRepository(db),
    tickets: new TicketRepository(db),
    articles: new ArticleRepository(db),
    idempotency: new IdempotencyRepository(db),
  };
}

/** Who is acting, and whether the action went through Service-desk assist (agent) on their behalf. */
export interface Actor {
  readonly employee: Employee;
  readonly viaAgent: boolean;
}

export type AppEnv = {
  Variables: {
    repos: Repositories;
    clock: () => Date;
    calendar: BusinessCalendar | undefined;
    actor: Actor;
  };
};
