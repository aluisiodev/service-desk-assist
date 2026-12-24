import { randomUUID } from 'node:crypto';
import type { Client, InValue, Row } from '@libsql/client';
import {
  ClosedBySchema,
  ConversationStatusSchema,
  HandoffReasonSchema,
  SupportGroupSchema,
  type ClosedBy,
  type ConversationStatus,
  type HandoffReason,
  type SupportGroup,
} from '@sda/domain';
import { z } from 'zod';
import {
  AgentTraceSchema,
  MessageBlockSchema,
  type AgentTrace,
  type ChatMessage,
  type MessageBlock,
  type MessageRole,
} from '../../lib/chat';
import { integer, nullableNumber, nullableText, text } from '../db/rows';

export interface Conversation {
  readonly id: string;
  readonly employeeId: string;
  readonly employeeName: string;
  readonly employeeEmail: string;
  readonly employeeDepartment: string;
  readonly status: ConversationStatus;
  readonly assignedAnalystId: string | null;
  readonly assignedAnalystName: string | null;
  readonly handoffReason: HandoffReason | null;
  readonly handoffSummary: string | null;
  readonly handoffGroup: SupportGroup | null;
  readonly handoffConfidence: number | null;
  readonly handoffTicketId: string | null;
  readonly handoffAt: string | null;
  readonly closedBy: ClosedBy | null;
  readonly closedAt: string | null;
  readonly employeeMessageCount: number;
  readonly lastMessageAt: string;
  readonly lastMessagePreview: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
}

export interface ConversationOwner {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly department: string;
}

export interface NewMessage {
  /** For a message that must appear only once: storing the same id again keeps the first one. */
  readonly id?: string;
  readonly role: MessageRole;
  readonly authorId: string | null;
  readonly authorName: string | null;
  readonly text: string;
  readonly blocks?: readonly MessageBlock[];
  readonly trace?: AgentTrace | null;
  /** Employee message answered by the assistant: counts toward the session limit. */
  readonly countsTowardLimit?: boolean;
}

/** Prefix of the operation that saves an analyst's reply to a ticket: `reply-<message>-<ticket>`. */
export const replyOperation = (messageId: string): string => `reply-${messageId}`;

/** Fields changed in a state transition. */
export type ConversationChanges = Partial<
  Pick<
    Conversation,
    | 'status'
    | 'assignedAnalystId'
    | 'assignedAnalystName'
    | 'handoffReason'
    | 'handoffSummary'
    | 'handoffGroup'
    | 'handoffConfidence'
    | 'handoffTicketId'
    | 'handoffAt'
    | 'closedBy'
    | 'closedAt'
  >
>;

const CHANGE_COLUMNS: Record<keyof ConversationChanges, string> = {
  status: 'status',
  assignedAnalystId: 'assigned_analyst_id',
  assignedAnalystName: 'assigned_analyst_name',
  handoffReason: 'handoff_reason',
  handoffSummary: 'handoff_summary',
  handoffGroup: 'handoff_group',
  handoffConfidence: 'handoff_confidence',
  handoffTicketId: 'handoff_ticket_id',
  handoffAt: 'handoff_at',
  closedBy: 'closed_by',
  closedAt: 'closed_at',
};

const nullableEnum = <T extends z.ZodType>(schema: T, value: string | null): z.output<T> | null =>
  value === null ? null : schema.parse(value);

function toConversation(row: Row): Conversation {
  return {
    id: text(row, 'id'),
    employeeId: text(row, 'employee_id'),
    employeeName: text(row, 'employee_name'),
    employeeEmail: text(row, 'employee_email'),
    employeeDepartment: text(row, 'employee_department'),
    status: ConversationStatusSchema.parse(text(row, 'status')),
    assignedAnalystId: nullableText(row, 'assigned_analyst_id'),
    assignedAnalystName: nullableText(row, 'assigned_analyst_name'),
    handoffReason: nullableEnum(HandoffReasonSchema, nullableText(row, 'handoff_reason')),
    handoffSummary: nullableText(row, 'handoff_summary'),
    handoffGroup: nullableEnum(SupportGroupSchema, nullableText(row, 'handoff_group')),
    handoffConfidence: nullableNumber(row, 'handoff_confidence'),
    handoffTicketId: nullableText(row, 'handoff_ticket_id'),
    handoffAt: nullableText(row, 'handoff_at'),
    closedBy: nullableEnum(ClosedBySchema, nullableText(row, 'closed_by')),
    closedAt: nullableText(row, 'closed_at'),
    employeeMessageCount: integer(row, 'employee_message_count'),
    lastMessageAt: text(row, 'last_message_at'),
    lastMessagePreview: nullableText(row, 'last_message_preview'),
    createdAt: text(row, 'created_at'),
    updatedAt: text(row, 'updated_at'),
    version: integer(row, 'version'),
  };
}

const BlocksSchema = z.array(MessageBlockSchema);

function toMessage(row: Row): ChatMessage {
  const role = text(row, 'role');
  const trace = nullableText(row, 'trace');
  return {
    id: text(row, 'id'),
    seq: integer(row, 'seq'),
    role: role === 'employee' || role === 'agent' || role === 'analyst' ? role : 'system',
    authorName: nullableText(row, 'author_name'),
    text: text(row, 'text'),
    blocks: BlocksSchema.parse(JSON.parse(text(row, 'blocks'))),
    trace: trace === null ? null : AgentTraceSchema.parse(JSON.parse(trace)),
    createdAt: text(row, 'created_at'),
  };
}

const preview = (s: string): string => (s.length > 120 ? `${s.slice(0, 117)}…` : s);

export class ConversationRepository {
  constructor(private readonly db: Client) {}

  async findById(id: string): Promise<Conversation | null> {
    const rs = await this.db.execute({ sql: 'SELECT * FROM conversations WHERE id = ?', args: [id] });
    const row = rs.rows[0];
    return row ? toConversation(row) : null;
  }

  /** The employee's most recent open conversation (to "pick up where I left off"). */
  async findActiveByEmployee(employeeId: string): Promise<Conversation | null> {
    const rs = await this.db.execute({
      sql: `SELECT * FROM conversations WHERE employee_id = ? AND status != 'closed'
            ORDER BY created_at DESC LIMIT 1`,
      args: [employeeId],
    });
    const row = rs.rows[0];
    return row ? toConversation(row) : null;
  }

  /**
   * Conversations for the analyst console: all open ones with at least one message and
   * those closed since `closedSince`. Empty conversations (screen opened only) are left out.
   */
  async listForConsole(closedSince: Date, limit = 200): Promise<Conversation[]> {
    const rs = await this.db.execute({
      sql: `SELECT * FROM conversations
            WHERE last_message_preview IS NOT NULL AND (status != 'closed' OR closed_at >= ?)
            ORDER BY last_message_at DESC LIMIT ?`,
      args: [closedSince.toISOString(), limit],
    });
    return rs.rows.map(toConversation);
  }

  /** One open conversation per employee: two first visits at the same time get the same one. */
  async createIfNoneActive(owner: ConversationOwner, now: Date): Promise<Conversation> {
    const id = `c_${randomUUID()}`;
    const at = now.toISOString();
    await this.db.execute({
      sql: `INSERT INTO conversations (id, employee_id, employee_name, employee_email, employee_department, status,
              last_message_at, created_at, updated_at)
            SELECT ?, ?, ?, ?, ?, 'agent', ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM conversations WHERE employee_id = ? AND status != 'closed')`,
      args: [id, owner.id, owner.name, owner.email, owner.department, at, at, at, owner.id],
    });
    const active = await this.findActiveByEmployee(owner.id);
    if (!active) throw new Error('Created conversation not found');
    return active;
  }

  /** Stores a message and updates the conversation summary, atomically. */
  async appendMessage(conversationId: string, message: NewMessage, now: Date): Promise<ChatMessage> {
    const stored = await this.insertMessage(conversationId, message, now, false);
    if (!stored) throw new Error('Stored message not found');
    return stored;
  }

  /**
   * Stores a reply of the assistant only if the conversation is still with it, checked in the
   * same transaction. Returns null if an analyst took the conversation, or it was closed.
   */
  async appendAgentReply(conversationId: string, message: NewMessage, now: Date): Promise<ChatMessage | null> {
    return this.insertMessage(conversationId, message, now, true);
  }

  private async insertMessage(
    conversationId: string,
    message: NewMessage,
    now: Date,
    onlyWithAgent: boolean,
  ): Promise<ChatMessage | null> {
    const condition = onlyWithAgent ? `AND status = 'agent'` : '';
    const id = message.id ?? randomUUID();
    const at = now.toISOString();
    const countIncrement = message.role === 'employee' && message.countsTowardLimit ? 1 : 0;
    await this.db.batch(
      [
        {
          sql: `INSERT INTO messages (id, conversation_id, role, author_id, author_name, text, blocks, trace, created_at)
                SELECT ?, id, ?, ?, ?, ?, ?, ?, ? FROM conversations WHERE id = ? ${condition}
                ON CONFLICT (id) DO NOTHING`,
          args: [
            id,
            message.role,
            message.authorId,
            message.authorName,
            message.text,
            JSON.stringify(message.blocks ?? []),
            message.trace ? JSON.stringify(message.trace) : null,
            at,
            conversationId,
          ],
        },
        {
          // The preview (used in the console queue) shows the last thing said, not system notices.
          sql: `UPDATE conversations
                SET last_message_at = ?, updated_at = ?,
                    last_message_preview = CASE WHEN ? = 'system' THEN last_message_preview ELSE ? END,
                    employee_message_count = employee_message_count + ?
                WHERE id = ? ${condition}`,
          args: [at, at, message.role, preview(message.text), countIncrement, conversationId],
        },
      ],
      'write',
    );
    return this.findMessage(id);
  }

  async listMessages(conversationId: string, afterSeq = 0, limit = 500): Promise<ChatMessage[]> {
    const rs = await this.db.execute({
      sql: 'SELECT * FROM messages WHERE conversation_id = ? AND seq > ? ORDER BY seq LIMIT ?',
      args: [conversationId, afterSeq, limit],
    });
    return rs.rows.map(toMessage);
  }

  /** Last `limit` messages, in chronological order (context sent to the AI). */
  async listRecentMessages(conversationId: string, limit: number): Promise<ChatMessage[]> {
    const rs = await this.db.execute({
      sql: 'SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq',
      args: [conversationId, limit],
    });
    return rs.rows.map(toMessage);
  }

  async findMessage(id: string): Promise<ChatMessage | null> {
    const rs = await this.db.execute({ sql: 'SELECT * FROM messages WHERE id = ?', args: [id] });
    const row = rs.rows[0];
    return row ? toMessage(row) : null;
  }

  /** A reply that this analyst wrote in this conversation. */
  async findOwnReply(conversationId: string, messageId: string, analystId: string): Promise<ChatMessage | null> {
    const rs = await this.db.execute({
      sql: `SELECT * FROM messages WHERE id = ? AND conversation_id = ? AND role = 'analyst' AND author_id = ?`,
      args: [messageId, conversationId, analystId],
    });
    return rs.rows[0] ? toMessage(rs.rows[0]) : null;
  }

  /**
   * Which analyst replies are in a ticket (message → ticket). It reads the log of ticket writes,
   * which only says "done" after the ticket system confirmed.
   */
  async savedReplies(conversationId: string): Promise<Record<string, string>> {
    const rs = await this.db.execute({
      // The range is every key that starts with the prefix, alone or followed by "-<ticket>".
      sql: `SELECT m.id, o.ticket_id FROM messages m
            JOIN ticket_operations o
              ON o.actor_id = m.author_id AND o.key >= ? || m.id AND o.key < ? || m.id || '.'
            WHERE m.conversation_id = ? AND m.role = 'analyst' AND o.status = 'done' AND o.ticket_id IS NOT NULL
            ORDER BY o.touched_at DESC`,
      args: [replyOperation(''), replyOperation(''), conversationId],
    });
    return Object.fromEntries(rs.rows.map((row) => [text(row, 'id'), text(row, 'ticket_id')]));
  }

  /** The last thing the assistant or an analyst said (system notices do not count). */
  async lastReplyId(conversationId: string): Promise<string | null> {
    const rs = await this.db.execute({
      sql: `SELECT id FROM messages WHERE conversation_id = ? AND role IN ('agent', 'analyst') ORDER BY seq DESC LIMIT 1`,
      args: [conversationId],
    });
    return rs.rows[0] ? text(rs.rows[0], 'id') : null;
  }

  /** Updates the blocks of a message (e.g. a draft that became "confirmed"). */
  async replaceBlocks(id: string, blocks: readonly MessageBlock[]): Promise<ChatMessage | null> {
    await this.db.execute({ sql: 'UPDATE messages SET blocks = ? WHERE id = ?', args: [JSON.stringify(blocks), id] });
    return this.findMessage(id);
  }

  /**
   * Applies a state change only if nobody changed the conversation since it was read
   * (optimistic control by `version`). Returns null on conflict.
   */
  async update(current: Conversation, changes: ConversationChanges, now: Date): Promise<Conversation | null> {
    const sets = ['version = version + 1', 'updated_at = ?'];
    const args: InValue[] = [now.toISOString()];
    for (const key of Object.keys(changes) as (keyof ConversationChanges)[]) {
      const value = changes[key];
      if (value === undefined) continue;
      sets.push(`${CHANGE_COLUMNS[key]} = ?`);
      args.push(value);
    }
    const rs = await this.db.execute({
      sql: `UPDATE conversations SET ${sets.join(', ')} WHERE id = ? AND version = ?`,
      args: [...args, current.id, current.version],
    });
    if (rs.rowsAffected === 0) return null;
    return this.findById(current.id);
  }
}
