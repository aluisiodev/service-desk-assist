import type { Client, Row } from '@libsql/client';
import {
  DraftViewSchema,
  type DraftKind,
  type DraftStatus,
  type DraftView,
  type NewTicketDraft,
  type TicketUpdateDraft,
} from '../../lib/chat';
import { nullableText, text } from '../db/rows';

export interface Draft {
  readonly view: DraftView;
  readonly conversationId: string;
  readonly employeeId: string;
  readonly messageId: string | null;
}

export type NewDraft =
  | { readonly kind: 'create'; readonly data: NewTicketDraft }
  | { readonly kind: 'comment' | 'reopen'; readonly data: TicketUpdateDraft };

/** Numbers start at D-381. */
const DRAFT_NUMBER_OFFSET = 380;

function toDraft(row: Row): Draft {
  const view = DraftViewSchema.parse({
    id: text(row, 'id'),
    kind: text(row, 'kind'),
    status: text(row, 'status'),
    ticketId: nullableText(row, 'ticket_id'),
    data: JSON.parse(text(row, 'data')) as unknown,
  });
  return {
    view,
    conversationId: text(row, 'conversation_id'),
    employeeId: text(row, 'employee_id'),
    messageId: nullableText(row, 'message_id'),
  };
}

export class DraftRepository {
  constructor(private readonly db: Client) {}

  /** Creates a pending draft and marks the previous ones in the conversation as superseded. */
  async create(conversationId: string, employeeId: string, draft: NewDraft, now: Date): Promise<Draft> {
    const at = now.toISOString();
    const results = await this.db.batch(
      [
        {
          sql: `UPDATE ticket_drafts SET status = 'superseded', updated_at = ?
                WHERE conversation_id = ? AND status = 'pending'`,
          args: [at, conversationId],
        },
        {
          sql: `INSERT INTO ticket_drafts (conversation_id, employee_id, kind, data, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
          args: [conversationId, employeeId, draft.kind, JSON.stringify(draft.data), at, at],
        },
        {
          sql: `UPDATE ticket_drafts SET id = 'D-' || (seq + ${DRAFT_NUMBER_OFFSET}) WHERE seq = last_insert_rowid()`,
          args: [],
        },
        { sql: 'SELECT * FROM ticket_drafts WHERE seq = last_insert_rowid()', args: [] },
      ],
      'write',
    );
    const row = results.at(-1)?.rows[0];
    if (!row) throw new Error('Created draft not found');
    return toDraft(row);
  }

  async findById(id: string): Promise<Draft | null> {
    const rs = await this.db.execute({
      sql: 'SELECT * FROM ticket_drafts WHERE id = ?',
      args: [id.trim().toUpperCase()],
    });
    const row = rs.rows[0];
    return row ? toDraft(row) : null;
  }

  /** The conversation's most recent pending draft, if any. */
  async findPending(conversationId: string): Promise<Draft | null> {
    const rs = await this.db.execute({
      sql: `SELECT * FROM ticket_drafts WHERE conversation_id = ? AND status = 'pending' ORDER BY seq DESC LIMIT 1`,
      args: [conversationId],
    });
    const row = rs.rows[0];
    return row ? toDraft(row) : null;
  }

  async attachMessage(id: string, messageId: string): Promise<void> {
    await this.db.execute({ sql: 'UPDATE ticket_drafts SET message_id = ? WHERE id = ?', args: [messageId, id] });
  }

  /** Changes the status only if the draft is still pending (avoids confirming twice). */
  async settle(
    id: string,
    status: Exclude<DraftStatus, 'pending'>,
    ticketId: string | null,
    now: Date,
  ): Promise<boolean> {
    const rs = await this.db.execute({
      sql: `UPDATE ticket_drafts SET status = ?, ticket_id = ?, updated_at = ? WHERE id = ? AND status = 'pending'`,
      args: [status, ticketId, now.toISOString(), id],
    });
    return rs.rowsAffected === 1;
  }

  /**
   * Last step of a confirmation: the ticket was written and the employee was told. A confirmed
   * draft without a ticket is one that is being saved now, or that stopped halfway.
   */
  async complete(id: string, ticketId: string): Promise<void> {
    await this.db.execute({ sql: 'UPDATE ticket_drafts SET ticket_id = ? WHERE id = ?', args: [ticketId, id] });
  }

  /** Confirmations that started in this period and never finished. */
  async findUnfinished(since: Date, until: Date, limit = 20): Promise<Draft[]> {
    const rs = await this.db.execute({
      sql: `SELECT * FROM ticket_drafts
            WHERE status = 'confirmed' AND ticket_id IS NULL AND updated_at >= ? AND updated_at < ?
            ORDER BY seq LIMIT ?`,
      args: [since.toISOString(), until.toISOString(), limit],
    });
    return rs.rows.map(toDraft);
  }

  /** Continues a confirmation that started before `until`. Only one of two simultaneous attempts gets it. */
  async takeOver(id: string, until: Date, now: Date): Promise<boolean> {
    const rs = await this.db.execute({
      sql: `UPDATE ticket_drafts SET updated_at = ?
            WHERE id = ? AND status = 'confirmed' AND ticket_id IS NULL AND updated_at < ?`,
      args: [now.toISOString(), id, until.toISOString()],
    });
    return rs.rowsAffected === 1;
  }

  async updateData(id: string, data: NewDraft['data']): Promise<void> {
    await this.db.execute({ sql: 'UPDATE ticket_drafts SET data = ? WHERE id = ?', args: [JSON.stringify(data), id] });
  }

  /** Returns the draft to pending (when the creation in the service desk fails). */
  async reopen(id: string, now: Date): Promise<void> {
    await this.db.execute({
      sql: `UPDATE ticket_drafts SET status = 'pending', ticket_id = NULL, updated_at = ? WHERE id = ?`,
      args: [now.toISOString(), id],
    });
  }
}

export type { DraftKind };
