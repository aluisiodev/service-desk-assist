'use server';

import { isServiceAccount } from '@sda/domain';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { SESSION_COOKIE } from '@/server/auth/session';
import { company } from '@/server/company';
import { startSession } from '@/server/auth/session-cookie';
import { container } from '@/server/container';
import { env } from '@/server/env';
import { secureCookie } from '@/server/origin';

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
  // With the real sign-in, this action must not be a way around it, even called directly.
  if (env().SIGN_IN !== 'demo') return { error: 'Sign in with your company account.' };
  const parsed = LoginSchema.safeParse({
    email: rawEmail,
    password: String(formData.get('password') ?? ''),
    remember: formData.get('remember') === 'on',
  });
  if (!parsed.success) {
    const fields = z.flattenError(parsed.error).fieldErrors;
    return { email: rawEmail, fieldErrors: { email: fields.email?.[0], password: fields.password?.[0] } };
  }

  const { serviceDesk } = await container();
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

  await startSession(employee, {
    remember: parsed.data.remember,
    secure: secureCookie((await headers()).get('origin')),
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
