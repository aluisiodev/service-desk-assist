import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../context';
import { forbidden, notFound } from '../errors';
import { requireActor } from '../middleware/auth';
import { validate } from '../middleware/validate';

const ByEmailQuerySchema = z.object({ email: z.email() });

/** /employees: employee directory, used by the login and by the analyst console. */
export function employeeRoutes() {
  return (
    new Hono<AppEnv>()
      // Login: the app looks up the employee by corporate email (protected by the API key).
      .get('/lookup', validate('query', ByEmailQuerySchema), async (c) => {
        const employee = await c.var.repos.employees.findByEmail(c.req.valid('query').email);
        if (!employee) throw notFound('Employee not found.');
        return c.json({ employee });
      })
      .get('/:id', requireActor, async (c) => {
        const { employee: actor } = c.var.actor;
        const id = c.req.param('id');
        if (actor.role !== 'analyst' && actor.id !== id) throw forbidden('You can only see your own profile.');
        const employee = await c.var.repos.employees.findById(id);
        if (!employee) throw notFound('Employee not found.');
        return c.json({ employee });
      })
  );
}
