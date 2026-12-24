import {
  ServiceDeskError,
  type ConnectorCall,
  type HelpCenter,
  type PeopleDirectory,
  type TicketConnector,
} from '@sda/ticket-desk';
import { createServiceDeskClient, type ServiceDeskClientOptions } from './client';

export interface BuiltInDesk {
  readonly connector: TicketConnector;
  readonly people: PeopleDirectory;
  readonly helpCenter: HelpCenter;
}

/** Connector for the ticket system that comes with the project (`services/service-desk`). */
export function createBuiltInDesk(options: ServiceDeskClientOptions): BuiltInDesk {
  const client = createServiceDeskClient(options);
  const as = ({ actorId, viaAgent, onRetry }: ConnectorCall) => client.forActor(actorId, { viaAgent, onRetry });

  return {
    connector: {
      name: 'built-in service desk',
      numberPrefixes: ['INC-', 'REQ-'],
      repeatsSafely: true,
      createTicket: (call, { requesterId, ...ticket }, key) =>
        as(call).createTicket(
          {
            ...ticket,
            // The core already checked who can open for whom and refused duplicates.
            ...(requesterId === call.actorId ? {} : { requesterId }),
            confirmedNotDuplicate: true,
          },
          key,
        ),
      getTicket: (call, id) => as(call).getTicket(id),
      listTickets: (call, { requesterId, status }) => as(call).listTickets({ requesterId, status }),
      addComment: (call, id, body, key) => as(call).addComment(id, { body }, key),
      reopenTicket: (call, id, reason, key) => as(call).reopenTicket(id, { reason }, key),
      transferTicket: (call, id, to, key) => as(call).transferTicket(id, to, key),
      resolveTicket: (call, id, note, key) =>
        as(call).changeStatus(id, { status: 'resolved', ...(note ? { note } : {}) }, key),
      getHistory: (call, id) => as(call).getTicketEvents(id),
    },
    people: {
      async findById(id) {
        try {
          return await client.forActor(id).getEmployee(id);
        } catch (err) {
          // The service answers "unauthorized" when the actor itself does not exist.
          if (err instanceof ServiceDeskError && (err.kind === 'not_found' || err.kind === 'unauthorized')) return null;
          throw err;
        }
      },
      findByEmail: (email) => client.findEmployeeByEmail(email),
    },
    helpCenter: { search: (query, limit) => client.searchArticles(query, limit) },
  };
}
