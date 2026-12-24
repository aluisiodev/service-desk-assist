import 'server-only';
import type { Employee } from '@sda/domain';
import { cookies } from 'next/headers';
import { container } from '../container';
import { SESSION_COOKIE } from './session';

/** Creates the session and stores its cookie. Only call it after confirming who the person is. */
export async function startSession(employee: Employee, opts: { remember: boolean; secure: boolean }): Promise<void> {
  const { sessions } = await container();
  const { token, expiresAt } = await sessions.create(employee, { remember: opts.remember, now: new Date() });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: opts.secure,
    path: '/',
    // Without "keep me signed in", the cookie is gone when the browser closes.
    ...(opts.remember ? { expires: expiresAt } : {}),
  });
}
