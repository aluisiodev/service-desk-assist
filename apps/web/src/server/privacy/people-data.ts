import type { Client, InStatement, Row } from '@libsql/client';

/** Everything the app itself keeps about a person. The tickets are in the ticket system. */
export interface PersonData {
  readonly email: string;
  readonly conversations: readonly {
    readonly id: string;
    readonly status: string;
    readonly name: string;
    readonly department: string;
    readonly createdAt: string;
    readonly closedAt: string | null;
    readonly summaryForTheAnalyst: string | null;
    readonly messages: readonly {
      readonly at: string;
      readonly from: string;
      readonly text: string;
      readonly cards: unknown;
      readonly decision: unknown;
    }[];
    readonly drafts: readonly { readonly id: string; readonly status: string; readonly data: unknown }[];
  }[];
  readonly sessions: readonly { readonly createdAt: string; readonly expiresAt: string }[];
}

/**
 * A conversation nobody will use again: closed before the limit, or left with the assistant since
 * then. One that waits for an analyst, or is with one, is still work to do.
 */
const EXPIRED = `((status = 'closed' AND COALESCE(closed_at, last_message_at) < ?) OR (status = 'agent' AND last_message_at < ?))`;
/** Conversations deleted per transaction. */
const BATCH = 50;
/** Google Forms sends a request again for a few days at most; after this, its key is only a leftover. */
const REQUEST_KEY_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

const json = (value: unknown): unknown => (typeof value === 'string' ? (JSON.parse(value) as unknown) : null);
const texts = (rows: readonly Row[], column: string) => rows.map((r) => String(r[column]));

/** Retention, export and deletion of what people wrote. */
export class PeopleData {
  constructor(private readonly db: Client) {}

  /** Deletes what is older than `days`, and the sessions that ended. Returns how many conversations. */
  async deleteOld(days: number, now: Date): Promise<number> {
    await this.db.execute({ sql: 'DELETE FROM sessions WHERE expires_at <= ?', args: [now.toISOString()] });
    if (days <= 0) return 0;
    const before = (d: number) => new Date(now.getTime() - d * DAY_MS).toISOString();
    const limit = before(days);
    let deleted = 0;
    for (;;) {
      const { rows } = await this.db.execute({
        sql: `SELECT id FROM conversations WHERE ${EXPIRED} LIMIT ${BATCH}`,
        args: [limit, limit],
      });
      if (rows.length === 0) break;
      // Checked again while deleting: the person may have written in the meantime.
      const gone = await this.deleteConversations(texts(rows, 'id'), { sql: EXPIRED, args: [limit, limit] });
      if (gone === 0) break;
      deleted += gone;
    }
    await this.db.execute({
      sql: `DELETE FROM ticket_operations WHERE key >= 'workspace:' AND key < 'workspace;' AND touched_at < ?`,
      args: [before(Math.max(days, REQUEST_KEY_DAYS))],
    });
    return deleted;
  }

  async export(email: string): Promise<PersonData> {
    const [conversations, messages, drafts, sessions] = await this.db.batch(
      [
        {
          sql: 'SELECT * FROM conversations WHERE LOWER(employee_email) = LOWER(?) ORDER BY created_at',
          args: [email],
        },
        {
          sql: `SELECT m.* FROM messages m JOIN conversations c ON c.id = m.conversation_id
                WHERE LOWER(c.employee_email) = LOWER(?) ORDER BY m.seq`,
          args: [email],
        },
        {
          sql: `SELECT d.* FROM ticket_drafts d JOIN conversations c ON c.id = d.conversation_id
                WHERE LOWER(c.employee_email) = LOWER(?) ORDER BY d.seq`,
          args: [email],
        },
        { sql: 'SELECT * FROM sessions WHERE LOWER(employee_email) = LOWER(?)', args: [email] },
      ],
      'read',
    );
    const of = (rows: readonly Row[], id: unknown) => rows.filter((r) => r.conversation_id === id);
    return {
      email,
      conversations: conversations!.rows.map((c) => ({
        id: String(c.id),
        status: String(c.status),
        name: String(c.employee_name),
        department: String(c.employee_department),
        createdAt: String(c.created_at),
        closedAt: c.closed_at === null ? null : String(c.closed_at),
        summaryForTheAnalyst: c.handoff_summary === null ? null : String(c.handoff_summary),
        messages: of(messages!.rows, c.id).map((m) => ({
          at: String(m.created_at),
          from: String(m.author_name ?? m.role),
          text: String(m.text),
          cards: json(m.blocks),
          decision: json(m.trace),
        })),
        drafts: of(drafts!.rows, c.id).map((d) => ({
          id: String(d.id),
          status: String(d.status),
          data: json(d.data),
        })),
      })),
      sessions: sessions!.rows.map((s) => ({ createdAt: String(s.created_at), expiresAt: String(s.expires_at) })),
    };
  }

  /** Deletes the conversations (open ones too) and signs the person out everywhere. */
  async deletePerson(email: string): Promise<{ conversations: number; sessions: number }> {
    const { rows } = await this.db.execute({
      sql: 'SELECT id FROM conversations WHERE LOWER(employee_email) = LOWER(?)',
      args: [email],
    });
    const ids = texts(rows, 'id');
    let conversations = 0;
    for (let i = 0; i < ids.length; i += BATCH)
      conversations += await this.deleteConversations(ids.slice(i, i + BATCH));
    const sessions = await this.db.execute({
      sql: 'DELETE FROM sessions WHERE LOWER(employee_email) = LOWER(?)',
      args: [email],
    });
    return { conversations, sessions: sessions.rowsAffected };
  }

  /**
   * Deletes the conversations with their messages, drafts and the record of what they wrote to the
   * ticket system. That record is what avoids double tickets, and it goes with the conversation:
   * without it, there is no draft left to confirm again. The numbers of the drafts are not reused.
   */
  private async deleteConversations(
    ids: readonly string[],
    only: { sql: string; args: readonly string[] } = { sql: '1 = 1', args: [] },
  ): Promise<number> {
    const chosen = `SELECT id FROM conversations WHERE id IN (${ids.map(() => '?').join(', ')}) AND ${only.sql}`;
    const args = [...ids, ...only.args];
    // Every key that starts with the prefix, the id and "-" (the character after it is ".").
    const operationsOf = (prefixes: readonly string[], id: string, table: string): InStatement => ({
      sql: `DELETE FROM ticket_operations WHERE EXISTS (
              SELECT 1 FROM ${table} WHERE ${prefixes
                .map((p) => `(key >= '${p}-' || ${id} || '-' AND key < '${p}-' || ${id} || '.')`)
                .join(' OR ')})`,
      args,
    });
    const results = await this.db.batch(
      [
        operationsOf(
          ['reply'],
          'm.id',
          `(SELECT id FROM messages WHERE role = 'analyst' AND conversation_id IN (${chosen})) m`,
        ),
        operationsOf(['draft', 'handoff', 'critical', 'resolve'], 'c.id', `(${chosen}) c`),
        { sql: `DELETE FROM ticket_drafts WHERE conversation_id IN (${chosen})`, args },
        { sql: `DELETE FROM messages WHERE conversation_id IN (${chosen})`, args },
        { sql: `DELETE FROM conversations WHERE id IN (${chosen})`, args },
      ],
      'write',
    );
    return results.at(-1)!.rowsAffected;
  }
}
