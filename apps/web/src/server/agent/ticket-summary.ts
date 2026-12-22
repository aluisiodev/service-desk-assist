import type { TicketView } from '@sda/domain';
import type { TicketSummary } from '../../lib/chat';

/** Converts the service desk ticket to the format of the chat cards. */
export function toTicketSummary(t: TicketView): TicketSummary {
  return {
    id: t.id,
    type: t.type,
    title: t.title,
    description: t.description,
    category: t.category,
    priority: t.priority,
    status: t.status,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    dueAt: t.sla.dueAt,
    overdue: t.sla.overdue,
    slaTarget: t.sla.target,
  };
}
