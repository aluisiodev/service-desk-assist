import { createHash } from 'node:crypto';
import type { Client } from '@libsql/client';
import type { Employee } from '@sda/domain';
import { z } from 'zod';

const PERSON = /^([^<>]+?)\s*<([^<>\s]+)>(?:\s+(analyst)(?:\s+(N1|N2))?)?$/i;
const PREFIX = 'own-';

/** Always the same id for the same email, so the person keeps their tickets. */
const idFor = (email: string) => PREFIX + createHash('sha256').update(email).digest('hex').slice(0, 12);

/**
 * SERVICE_DESK_PEOPLE, separated by semicolons:
 * `Maria Lopes <maria@acme.com>; Rui Dias <rui@acme.com> analyst N2`
 */
export const PeopleSchema = z.string().transform((value, ctx): Employee[] => {
  const people = new Map<string, Employee>();
  for (const entry of value.split(';')) {
    const text = entry.trim();
    if (!text) continue;
    const match = PERSON.exec(text);
    const email = match?.[2]?.toLowerCase() ?? '';
    if (!match || !z.email().safeParse(email).success) {
      ctx.addIssue({ code: 'custom', message: `"${text}" must look like Maria Lopes <maria@acme.com> analyst N1` });
      return z.NEVER;
    }
    const analyst = match[3] !== undefined;
    people.set(email, {
      id: idFor(email),
      name: match[1]!.trim(),
      email,
      department: analyst ? 'IT · Service desk' : 'Not informed',
      role: analyst ? 'analyst' : 'employee',
      supportGroup: analyst ? (match[4]?.toUpperCase() === 'N2' ? 'N2' : 'N1') : null,
    });
  }
  return [...people.values()];
});

/**
 * Makes the directory match the list. Whoever left it keeps the tickets, but not the email or the role,
 * so they can no longer sign in. The sample people are not touched.
 */
export async function syncPeople(db: Client, people: readonly Employee[]): Promise<void> {
  const ids = people.map((p) => p.id);
  await db.batch(
    [
      {
        sql: `UPDATE employees SET email = id || '@removed.invalid', role = 'employee', support_group = NULL
              WHERE id LIKE '${PREFIX}%' AND id NOT IN (${ids.map(() => '?').join(', ')})`,
        args: ids,
      },
      ...people.map((p) => ({
        sql: `INSERT INTO employees (id, name, email, department, role, support_group) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (id) DO UPDATE SET name = excluded.name, email = excluded.email,
                department = excluded.department, role = excluded.role, support_group = excluded.support_group`,
        args: [p.id, p.name, p.email, p.department, p.role, p.supportGroup],
      })),
    ],
    'write',
  );
}
