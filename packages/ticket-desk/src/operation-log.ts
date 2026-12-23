/**
 * Memory of the write operations already sent to the ticket system, by person + key.
 *
 * It is what stops the same request from creating two tickets when the system has no idempotency of
 * its own: after a timeout nobody knows whether the ticket was created, so the next attempt
 * looks for it before creating another one.
 */
export interface OperationLog {
  /** Reserves the operation. Two simultaneous calls never both get "new" or "retry". */
  begin(op: OperationRef, at: Date): Promise<OperationState>;
  /** The system confirmed it. */
  done(op: OperationRef, ticketId: string): Promise<void>;
  /** No answer from the system: it may or may not have been done. */
  uncertain(op: OperationRef): Promise<void>;
  /** The system refused it: nothing was done, and the key can be used again. */
  forget(op: OperationRef): Promise<void>;
}

export interface OperationRef {
  readonly actorId: string;
  readonly key: string;
}

export type OperationState =
  | { readonly state: 'new' }
  | { readonly state: 'done'; readonly ticketId: string }
  /** An earlier attempt had no answer (or its process stopped). */
  | { readonly state: 'retry'; readonly firstTriedAt: Date }
  /** Another request with the same key is running now. */
  | { readonly state: 'busy' };

/** After this, a running operation is considered abandoned (the process stopped halfway). */
export const OPERATION_LEASE_MS = 60_000;

interface Entry {
  status: 'running' | 'uncertain' | 'done';
  readonly firstTriedAt: Date;
  touchedAt: Date;
  ticketId?: string;
}

/** For tests and scripts. The app stores it in the database. */
export function createMemoryOperationLog(): OperationLog {
  const entries = new Map<string, Entry>();
  const idOf = (op: OperationRef) => `${op.actorId}\n${op.key}`;
  return {
    async begin(op, at) {
      const entry = entries.get(idOf(op));
      if (!entry) {
        entries.set(idOf(op), { status: 'running', firstTriedAt: at, touchedAt: at });
        return { state: 'new' };
      }
      if (entry.status === 'done') return { state: 'done', ticketId: entry.ticketId! };
      const abandoned = at.getTime() - entry.touchedAt.getTime() > OPERATION_LEASE_MS;
      if (entry.status === 'running' && !abandoned) return { state: 'busy' };
      entry.status = 'running';
      entry.touchedAt = at;
      return { state: 'retry', firstTriedAt: entry.firstTriedAt };
    },
    async done(op, ticketId) {
      const entry = entries.get(idOf(op));
      if (entry) Object.assign(entry, { status: 'done', ticketId });
    },
    async uncertain(op) {
      const entry = entries.get(idOf(op));
      if (entry && entry.status !== 'done') entry.status = 'uncertain';
    },
    async forget(op) {
      if (entries.get(idOf(op))?.status !== 'done') entries.delete(idOf(op));
    },
  };
}
