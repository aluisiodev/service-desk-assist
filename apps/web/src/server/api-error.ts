import { ServiceDeskError } from '@sda/service-desk-client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ConversationError } from './conversations/service';

/**
 * Formato de erro das rotas /api. Fica separado de `http.ts` (que depende da sessão do
 * navegador) para também servir às rotas de integração, que não têm sessão.
 */
export interface ApiError {
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

export const apiError = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error: { code, message, ...extra } }, { status });

/** Traduz qualquer erro para uma resposta segura (sem detalhes internos). */
export function describeError(err: unknown): ApiError {
  if (err instanceof ConversationError) return { status: err.status, code: err.code, message: err.message };
  if (err instanceof z.ZodError) {
    return { status: 400, code: 'validation_error', message: err.issues[0]?.message ?? 'Dados inválidos.' };
  }
  if (err instanceof ServiceDeskError && err.kind === 'unavailable') {
    return {
      status: 503,
      code: 'service_desk_unavailable',
      message: 'O sistema de chamados está indisponível. Tente em instantes.',
    };
  }
  console.error('[api] erro inesperado', err);
  return { status: 500, code: 'internal_error', message: 'Algo deu errado do nosso lado. Tente de novo.' };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new z.ZodError([{ code: 'custom', path: [], message: 'Corpo da requisição inválido.', input: undefined }]);
  }
}
