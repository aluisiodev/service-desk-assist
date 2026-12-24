/**
 * App database (separate from the service desk database): login sessions, conversations,
 * messages and the state of each conversation. Survives restarts.
 *
 * Each migration runs once, in order, the first time a version of the app that has it opens the
 * database. **Never edit one that was already released**: add another at the end. For a change
 * that an older version could not live with (removing or renaming), see docs/operations.md.
 */
export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly statements: readonly string[];
}

/** "IF NOT EXISTS" because databases created before there were migrations already have these tables. */
const INITIAL: Migration = {
  version: 1,
  name: 'initial tables',
  statements: [
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash     TEXT PRIMARY KEY,
      employee_id    TEXT NOT NULL,
      employee_name  TEXT NOT NULL,
      employee_email TEXT NOT NULL,
      department     TEXT NOT NULL,
      role           TEXT NOT NULL CHECK (role IN ('employee', 'analyst')),
      support_group  TEXT,
      created_at     TEXT NOT NULL,
      expires_at     TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at)',
    `CREATE TABLE IF NOT EXISTS conversations (
      id                     TEXT PRIMARY KEY,
      employee_id            TEXT NOT NULL,
      employee_name          TEXT NOT NULL,
      employee_email         TEXT NOT NULL,
      employee_department    TEXT NOT NULL,
      status                 TEXT NOT NULL CHECK (status IN ('agent', 'waiting_analyst', 'with_analyst', 'closed')),
      assigned_analyst_id    TEXT,
      assigned_analyst_name  TEXT,
      handoff_reason         TEXT,
      handoff_summary        TEXT,
      handoff_group          TEXT,
      handoff_confidence     REAL,
      handoff_ticket_id      TEXT,
      handoff_at             TEXT,
      closed_by              TEXT,
      closed_at              TEXT,
      employee_message_count INTEGER NOT NULL DEFAULT 0,
      last_message_at        TEXT NOT NULL,
      last_message_preview   TEXT,
      created_at             TEXT NOT NULL,
      updated_at             TEXT NOT NULL,
      -- Optimistic concurrency control: two analysts cannot take the same conversation.
      version                INTEGER NOT NULL DEFAULT 0
    )`,
    'CREATE INDEX IF NOT EXISTS idx_conversations_employee ON conversations (employee_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_conversations_queue ON conversations (status, last_message_at)',
    `CREATE TABLE IF NOT EXISTS messages (
      seq             INTEGER PRIMARY KEY AUTOINCREMENT,
      id              TEXT NOT NULL UNIQUE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id),
      role            TEXT NOT NULL CHECK (role IN ('employee', 'agent', 'analyst', 'system')),
      author_id       TEXT,
      author_name     TEXT,
      text            TEXT NOT NULL,
      blocks          TEXT NOT NULL DEFAULT '[]', -- JSON: cards, quick replies…
      trace           TEXT,                       -- JSON: the agent's decision
      created_at      TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, seq)',
    // Ticket/update drafts waiting for the employee's confirmation.
    `CREATE TABLE IF NOT EXISTS ticket_drafts (
      seq             INTEGER PRIMARY KEY AUTOINCREMENT,
      id              TEXT UNIQUE,              -- "D-381"
      conversation_id TEXT NOT NULL REFERENCES conversations(id),
      employee_id     TEXT NOT NULL,
      message_id      TEXT,                     -- agent message that shows the draft
      kind            TEXT NOT NULL CHECK (kind IN ('create', 'comment', 'reopen')),
      data            TEXT NOT NULL,            -- JSON
      status          TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'superseded')),
      ticket_id       TEXT,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_drafts_conversation ON ticket_drafts (conversation_id, status)',
    // Writes already sent to the ticket system: the same request never opens two tickets.
    `CREATE TABLE IF NOT EXISTS ticket_operations (
      actor_id       TEXT NOT NULL,
      key            TEXT NOT NULL,
      status         TEXT NOT NULL CHECK (status IN ('running', 'uncertain', 'done')),
      ticket_id      TEXT,
      first_tried_at TEXT NOT NULL,
      touched_at     TEXT NOT NULL,
      PRIMARY KEY (actor_id, key)
    )`,
    // AI replies per day (company's time zone), for the daily quota.
    `CREATE TABLE IF NOT EXISTS ai_usage (
      day   TEXT PRIMARY KEY,                 -- "2026-10-27"
      calls INTEGER NOT NULL
    )`,
  ],
};

export const MIGRATIONS: readonly Migration[] = [INITIAL];
