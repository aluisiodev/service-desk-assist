import { call } from './chat-api';
import {
  AnalystReplySchema,
  ConsoleSnapshotSchema,
  EmployeeTicketsSchema,
  QueueSchema,
  type AnalystReply,
  type ConsoleAction,
  type ConsoleSnapshot,
  type EmployeeTickets,
  type Queue,
  type ResolveTicketRequest,
} from './console';

/** Browser calls to the /api/console routes, with response validation. */

const base = (id: string) => `/api/console/conversations/${encodeURIComponent(id)}`;

export const fetchQueue = (): Promise<Queue> => call(QueueSchema, '/api/console/queue');

export const fetchConversation = (id: string, after = 0): Promise<ConsoleSnapshot> =>
  call(ConsoleSnapshotSchema, `${base(id)}?after=${after}`);

export const fetchEmployeeTickets = (id: string): Promise<EmployeeTickets> =>
  call(EmployeeTicketsSchema, `${base(id)}/tickets`);

export const runConsoleAction = (id: string, action: ConsoleAction): Promise<ConsoleSnapshot> =>
  call(ConsoleSnapshotSchema, `${base(id)}/actions/${action}`, { method: 'POST' });

export const resolveTicket = (id: string, ticketId: string, input: ResolveTicketRequest): Promise<ConsoleSnapshot> =>
  call(ConsoleSnapshotSchema, `${base(id)}/tickets/${encodeURIComponent(ticketId)}/resolve`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

/** With `ticketId`, the reply is also saved to that ticket. */
export const sendAnalystMessage = (id: string, text: string, ticketId: string | null): Promise<AnalystReply> =>
  call(AnalystReplySchema, `${base(id)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ text, ...(ticketId ? { ticketId } : {}) }),
  });
