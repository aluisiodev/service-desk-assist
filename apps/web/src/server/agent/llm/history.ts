import { ticketNumber } from '@sda/domain';
import type { ChatMessage, MessageBlock } from '../../../lib/chat';
import { withoutSecrets } from '../../privacy/secrets';

export type ModelMessage = { role: 'user'; content: string } | { role: 'assistant'; content: string };

/** How many recent messages go to the model (cost × context). */
export const HISTORY_WINDOW = 14;

/** One line per card, so the model knows what the employee saw without spending tokens. */
function describeBlocks(blocks: readonly MessageBlock[]): string {
  const notes: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'ticket_list':
        notes.push(
          `[showed the list: ${b.tickets.map((t) => `${ticketNumber(t.id)}${t.overdue ? ' (overdue)' : ''}`).join(', ')}]`,
        );
        break;
      case 'ticket_card':
        notes.push(`[showed the ${ticketNumber(b.ticket.id)} card${b.ticket.overdue ? ', overdue' : ''}]`);
        break;
      case 'ticket_draft':
        notes.push(
          `[showed draft ${b.draft.id}, status ${b.draft.status}${b.draft.ticketId ? `, became ${ticketNumber(b.draft.ticketId)}` : ''}]`,
        );
        break;
      case 'article':
        notes.push(`[showed the article "${b.title}"]`);
        break;
      case 'quick_replies':
        notes.push(`[options: ${b.options.map((o) => o.label).join(' | ')}]`);
        break;
    }
  }
  return notes.join(' ');
}

/**
 * Converts the chat history into messages for the model. The history comes from our own
 * database (we do not use Mastra's memory): one source of truth, and control over the size.
 */
export function toModelMessages(history: readonly ChatMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const m of history.slice(-HISTORY_WINDOW)) {
    if (m.role === 'employee') {
      out.push({ role: 'user', content: m.text });
    } else if (m.role === 'agent') {
      const notes = describeBlocks(m.blocks);
      out.push({ role: 'assistant', content: notes ? `${m.text}\n${notes}` : m.text });
    } else if (m.role === 'analyst') {
      // An analyst may send a temporary password: the employee needs it, the AI does not.
      out.push({ role: 'assistant', content: `(Analyst ${m.authorName ?? ''} wrote): ${withoutSecrets(m.text)}` });
    } else {
      out.push({ role: 'assistant', content: `[system: ${m.text}]` });
    }
  }
  // Providers require the conversation to start with the user.
  while (out.length > 0 && out[0]!.role !== 'user') out.shift();
  return out;
}
