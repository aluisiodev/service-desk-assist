import { ServiceDeskError } from '@sda/ticket-desk';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ConversationError } from './conversations/service';
import { logger, requestId } from './log';

const log = logger('api');

/**
 * Error format of the /api routes. It is separate from `http.ts` (which depends on the browser
 * session) so it can also serve the integration routes, which have no session.
 */
export interface ApiError {
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

export const apiError = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error: { code, message, ...extra } }, { status });

/** Translates any error into a safe response (no internal details). */
export function describeError(err: unknown): ApiError {
  if (err instanceof ConversationError) return { status: err.status, code: err.code, message: err.message };
  if (err instanceof z.ZodError) {
    return { status: 400, code: 'validation_error', message: err.issues[0]?.message ?? 'Invalid data.' };
  }
  if (err instanceof ServiceDeskError && err.kind === 'unavailable') {
    return {
      status: 503,
      code: 'service_desk_unavailable',
      message: 'The ticket system is unavailable. Try again shortly.',
    };
  }
  log.error('unexpected error', {}, err);
  const id = requestId();
  return {
    status: 500,
    code: 'internal_error',
    message: `Something went wrong on our side. Please try again.${id ? ` If it keeps happening, give support this code: ${id}.` : ''}`,
  };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new z.ZodError([{ code: 'custom', path: [], message: 'Invalid request body.', input: undefined }]);
  }
}
