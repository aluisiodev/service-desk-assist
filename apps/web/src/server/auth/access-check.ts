import type { Employee } from '@sda/domain';
import type { SessionUser } from './sessions';

const TRUST_MS = 5 * 60_000;
/** While the directory does not answer, ask again sooner. */
const RETRY_MS = 30_000;

/**
 * Asks the directory again, every few minutes, whether a signed-in person is still there and with which
 * role. Without it, someone who left the company or the support team would keep the access of the session.
 */
export class AccessCheck {
  private readonly known = new Map<string, { readonly user: SessionUser; readonly until: number }>();

  constructor(private readonly findEmployeeByEmail: (email: string) => Promise<Employee | null>) {}

  /** The person as the directory describes them now, or null if they lost access. */
  async current(user: SessionUser, now: Date): Promise<SessionUser | null> {
    const at = now.getTime();
    const known = this.known.get(user.employeeId);
    if (known && known.until > at) return known.user;

    let employee: Employee | null;
    try {
      employee = await this.findEmployeeByEmail(user.email);
    } catch {
      // An outage of the ticket system must not sign everybody out.
      const last = known?.user ?? user;
      this.known.set(user.employeeId, { user: last, until: at + RETRY_MS });
      return last;
    }
    if (!employee || employee.id !== user.employeeId) {
      this.known.delete(user.employeeId);
      return null;
    }
    const { id, ...person } = employee;
    const fresh: SessionUser = { ...person, employeeId: id };
    this.known.set(id, { user: fresh, until: at + TRUST_MS });
    return fresh;
  }
}
