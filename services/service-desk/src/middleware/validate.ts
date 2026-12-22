import { zValidator } from '@hono/zod-validator';
import type { ValidationTargets } from 'hono';
import type { z } from 'zod';
import type { ErrorBody } from '../errors';

/** zValidator with an error response in the same format as the rest of the API. */
export function validate<T extends z.ZodType, Target extends keyof ValidationTargets>(target: Target, schema: T) {
  return zValidator(target, schema, (result, c) => {
    if (!result.success) {
      const body: ErrorBody = {
        error: {
          code: 'validation_error',
          message: 'Invalid data.',
          details: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      };
      return c.json(body, 400);
    }
    return undefined;
  });
}
