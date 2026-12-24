import { health } from '@/server/health';

export const dynamic = 'force-dynamic';

/** GET /api/health: for whoever watches the app (Docker, Render, an uptime monitor). No sign-in. */
export const GET = health;
