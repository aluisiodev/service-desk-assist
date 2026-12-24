import type { SessionUser } from '../src/server/auth/sessions';
import { ANA } from '../test/helpers';

/** The other employees of the sample data, so that the cases do not depend on one person's tickets. */
const employee = (first: string, last: string, department: string): SessionUser => ({
  ...ANA,
  employeeId: `emp-${first.toLowerCase()}`,
  name: `${first} ${last}`,
  email: `${first}.${last}@example.com`.toLowerCase(),
  department,
});

/** Overdue INC-20311, plus INC-20298, REQ-10442 and three finished tickets. */
export { ANA };
/** INC-20330: VPN error 809, open. */
export const BRUNO = employee('Bruno', 'Tavares', 'Sales');
/** REQ-10460: access to SAP FI, open. */
export const CARLA = employee('Carla', 'Mendes', 'Controlling');
/** INC-20325: Outlook does not open PDFs, waiting for Diego's answer. */
export const DIEGO = employee('Diego', 'Ramos', 'Marketing');
/** INC-20301: HR printer, resolved 2 days ago. */
export const ELISA = employee('Elisa', 'Prado', 'Human Resources');
