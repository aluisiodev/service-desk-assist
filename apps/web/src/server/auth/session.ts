import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { container } from '../container';
import type { EmployeeRole } from '@sda/domain';
import type { SessionUser } from './sessions';

export const SESSION_COOKIE = 'sda_session';

/** User of the current request (memoized per request). */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const { sessions, accessCheck } = await container();
  const now = new Date();
  const user = await sessions.find(token, now);
  if (!user || !accessCheck) return user;
  const current = await accessCheck.current(user, now);
  if (!current) await sessions.delete(token);
  return current;
});

/** For pages: requires login and the right role; otherwise redirects. */
export async function requireUser(role: 'employee' | 'analyst'): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect('/login');
  if (user.role !== role) redirect(user.role === 'analyst' ? '/console' : '/support');
  return user;
}

export const homeFor = (user: { readonly role: EmployeeRole }): string =>
  user.role === 'analyst' ? '/console' : '/support';
