import type { Client } from '@libsql/client';
import { OPERATION_LEASE_MS, type OperationLog, type OperationRef, type OperationState } from '@sda/ticket-desk';
import { nullableText, text } from '../db/rows';

/** Operation log in the app database: it survives restarts and is shared by every instance of the app. */
export class OperationLogRepository implements OperationLog {
  constructor(private readonly db: Client) {}

  async begin(op: OperationRef, at: Date): Promise<OperationState> {
    const now = at.toISOString();
    const inserted = await this.db.execute({
      sql: `INSERT OR IGNORE INTO ticket_operations (actor_id, key, status, first_tried_at, touched_at)
            VALUES (?, ?, 'running', ?, ?)`,
      args: [op.actorId, op.key, now, now],
    });
    if (inserted.rowsAffected === 1) return { state: 'new' };

    // A single UPDATE, so only one of two simultaneous attempts takes it over.
    const taken = await this.db.execute({
      sql: `UPDATE ticket_operations SET status = 'running', touched_at = ?
            WHERE actor_id = ? AND key = ? AND (status = 'uncertain' OR (status = 'running' AND touched_at < ?))`,
      args: [now, op.actorId, op.key, new Date(at.getTime() - OPERATION_LEASE_MS).toISOString()],
    });
    const { rows } = await this.db.execute({
      sql: 'SELECT status, ticket_id, first_tried_at FROM ticket_operations WHERE actor_id = ? AND key = ?',
      args: [op.actorId, op.key],
    });
    const row = rows[0];
    const ticketId = row && nullableText(row, 'ticket_id');
    if (row && ticketId && text(row, 'status') === 'done') return { state: 'done', ticketId };
    if (row && taken.rowsAffected === 1) {
      return { state: 'retry', firstTriedAt: new Date(text(row, 'first_tried_at')) };
    }
    return { state: 'busy' };
  }

  async done(op: OperationRef, ticketId: string): Promise<void> {
    await this.db.execute({
      sql: `UPDATE ticket_operations SET status = 'done', ticket_id = ? WHERE actor_id = ? AND key = ?`,
      args: [ticketId, op.actorId, op.key],
    });
  }

  async uncertain(op: OperationRef): Promise<void> {
    await this.db.execute({
      sql: `UPDATE ticket_operations SET status = 'uncertain' WHERE actor_id = ? AND key = ? AND status = 'running'`,
      args: [op.actorId, op.key],
    });
  }

  async forget(op: OperationRef): Promise<void> {
    await this.db.execute({
      sql: `DELETE FROM ticket_operations WHERE actor_id = ? AND key = ? AND status <> 'done'`,
      args: [op.actorId, op.key],
    });
  }
}
