'use server';

import { isServiceAccount } from '@sda/domain';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { SESSION_COOKIE } from '@/server/auth/session';
import { company } from '@/server/company';
import { container } from '@/server/container';

const LoginSchema = z.object({
  // Who can enter is decided by the directory of the connected system, not by the domain.
  email: z.email('Enter a valid email.').transform((e) => e.trim().toLowerCase()),
  // Demo sign-in: any password is accepted. Do not use it with real people.
  password: z.string().min(1, 'Enter your password.'),
  remember: z.boolean(),
});

export interface LoginState {
  readonly error?: string;
  readonly fieldErrors?: { readonly email?: string; readonly password?: string };
  readonly email?: string;
}

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const rawEmail = String(formData.get('email') ?? '');
  const parsed = LoginSchema.safeParse({
    email: rawEmail,
    password: String(formData.get('password') ?? ''),
    remember: formData.get('remember') === 'on',
  });
  if (!parsed.success) {
    const fields = z.flattenError(parsed.error).fieldErrors;
    return { email: rawEmail, fieldErrors: { email: fields.email?.[0], password: fields.password?.[0] } };
  }

  const { serviceDesk, sessions } = await container();
  let employee;
  try {
    employee = await serviceDesk.findEmployeeByEmail(parsed.data.email);
  } catch {
    return { email: rawEmail, error: 'The service desk is unavailable right now. Try again shortly.' };
  }
  // The integration service account answers like a nonexistent email: nobody signs in with it.
  if (!employee || isServiceAccount(employee)) {
    const { supportPhone } = company();
    return {
      email: rawEmail,
      error: `We could not find this corporate email. Check the address${supportPhone ? ` or call ${supportPhone}` : ''}.`,
    };
  }

  const { token, expiresAt } = await sessions.create(employee, { remember: parsed.data.remember, now: new Date() });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // Browsers drop a secure cookie on plain http, which is how a test on the local network runs.
    secure: process.env.NODE_ENV === 'production' && !process.env.APP_ORIGIN?.startsWith('http://'),
    path: '/',
    // Without "keep me signed in", the cookie is gone when the browser closes.
    ...(parsed.data.remember ? { expires: expiresAt } : {}),
  });
  redirect(employee.role === 'analyst' ? '/console' : '/support');
}

export async function logout(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    const { sessions } = await container();
    await sessions.delete(token);
  }
  store.delete(SESSION_COOKIE);
  redirect('/login');
}
