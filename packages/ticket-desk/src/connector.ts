import type {
  ArticleHit,
  Category,
  Employee,
  Impact,
  Priority,
  SupportGroup,
  Ticket,
  TicketEvent,
  TicketListFilter,
  TicketSource,
  TicketType,
} from '@sda/domain';
import type { OnRetry } from './http';

/** Who the call is for. The connector passes it on if the system records it; the core already checked it. */
export interface ConnectorCall {
  /** Employee or analyst id, from the session. */
  readonly actorId: string;
  /** The assistant is acting for the person. */
  readonly viaAgent: boolean;
  readonly onRetry?: OnRetry | undefined;
}

export interface NewTicket {
  readonly requesterId: string;
  readonly type: TicketType;
  readonly category: Category;
  readonly title: string;
  readonly description: string;
  readonly priority: Priority;
  readonly priorityReason?: string | undefined;
  readonly impact: Impact;
  readonly source: TicketSource;
}

export interface TicketQuery {
  /** Without it, the tickets of everybody (reports and analysts only). */
  readonly requesterId?: string | undefined;
  readonly status: TicketListFilter;
  readonly limit: number;
}

/**
 * What a ticket system must offer to work with the assistant. The four operations are required;
 * the optional ones turn on extra features when the system has them.
 *
 * A connector only translates: it never decides who can see a ticket, what is a duplicate or when a
 * deadline is due. Those rules live in the core (`createTicketDesk`), the same for every system.
 *
 * Errors: throw `ServiceDeskError`. `not_found` when the ticket does not exist, and `unavailable`
 * when it is not possible to know whether the operation was done (timeout, network, 5xx).
 */
export interface TicketConnector {
  /** Shown in the log at startup. */
  readonly name: string;
  /**
   * How ticket numbers start: `INC-` for INC-20311, `INC` for INC0012345, `#` for numbers
   * only (written as #1234). It is how the chat recognizes a ticket number in a sentence.
   */
  readonly numberPrefixes: readonly string[];
  /** The system honors the idempotency key: repeating a request with the same key never runs it twice. */
  readonly repeatsSafely: boolean;

  createTicket(call: ConnectorCall, ticket: NewTicket, key: string): Promise<Ticket>;
  getTicket(call: ConnectorCall, id: string): Promise<Ticket>;
  /** Most recently updated first. */
  listTickets(call: ConnectorCall, query: TicketQuery): Promise<Ticket[]>;
  addComment(call: ConnectorCall, id: string, body: string, key: string): Promise<Ticket>;

  /** Without it, the assistant never offers to reopen a ticket. */
  reopenTicket?(call: ConnectorCall, id: string, reason: string, key: string): Promise<Ticket>;
  /** Without it, the case summary is added to the ticket as information for the analyst. */
  transferTicket?(
    call: ConnectorCall,
    id: string,
    to: { readonly group: SupportGroup; readonly summary: string },
    key: string,
  ): Promise<Ticket>;
  /** Without it, the analyst console has no "Resolve" button. The core only lets analysts use it. */
  resolveTicket?(call: ConnectorCall, id: string, note: string | undefined, key: string): Promise<Ticket>;
  /** Without it, the assistant does not see what was already written in the ticket. */
  getHistory?(call: ConnectorCall, id: string): Promise<TicketEvent[]>;
}

/** Who can sign in. It may be the ticket system itself or another source. */
export interface PeopleDirectory {
  findById(id: string): Promise<Employee | null>;
  findByEmail(email: string): Promise<Employee | null>;
}

/** Help center articles, best match first. */
export interface HelpCenter {
  search(query: string, limit: number): Promise<ArticleHit[]>;
}
