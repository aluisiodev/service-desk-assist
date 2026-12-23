import type { Client } from '@libsql/client';
import { companyTimeZone } from '../../lib/time-zone';

/** The quota restarts at midnight in the company's time zone. */
const localDay = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: companyTimeZone() }).format(d); // AAAA-MM-DD

/**
 * Daily quota of AI replies (for the whole app), stored in the database so it survives
 * restarts. When it runs out, the chat keeps working in basic mode.
 */
export class AiBudget {
  constructor(
    private readonly db: Client,
    /** Maximum AI replies per day; 0 turns the quota off. */
    readonly dailyLimit: number,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Uses one reply from today's quota. Returns false if the quota is used up. Atomic. */
  async tryConsume(): Promise<boolean> {
    if (this.dailyLimit <= 0) return true;
    const rs = await this.db.execute({
      sql: `INSERT INTO ai_usage (day, calls) VALUES (?, 1)
            ON CONFLICT(day) DO UPDATE SET calls = calls + 1 WHERE calls < ?
            RETURNING calls`,
      args: [localDay(this.clock()), this.dailyLimit],
    });
    return rs.rows.length > 0;
  }

  async usedToday(): Promise<number> {
    const rs = await this.db.execute({
      sql: 'SELECT calls FROM ai_usage WHERE day = ?',
      args: [localDay(this.clock())],
    });
    return Number(rs.rows[0]?.['calls'] ?? 0);
  }
}
