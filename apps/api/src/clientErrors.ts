import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { logLine } from './logging.ts';

const report = z.object({
  kind: z.enum(['render', 'error', 'unhandledrejection']),
  message: z.string().max(500),
  stack: z.string().max(4000).optional(),
  path: z.string().max(300).optional(),
}).strict();

/**
 * Browser crashes, which otherwise leave no trace. No session is required, because a
 * crash can happen before or during login; the same-origin check and a global cap keep
 * it from becoming a log-flooding endpoint.
 */
export function createClientErrorRoutes(origin: string, maxPerMinute = 60) {
  const app = new Hono();
  // ponytail: one global per-minute cap; per-IP buckets if a single client can drown the rest.
  let windowStart = Date.now();
  let count = 0;
  app.use('*', bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.body(null, 413) }));
  app.post('/', async (c) => {
    if (c.req.header('Origin') !== origin) return c.body(null, 403);
    if (Date.now() - windowStart > 60_000) { windowStart = Date.now(); count = 0; }
    if (++count > maxPerMinute) return c.body(null, 429);
    const parsed = report.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.body(null, 400);
    // Path only: query strings can carry search terms typed by the user.
    logLine({ level: 'error', source: 'client', ...parsed.data, path: parsed.data.path?.split('?')[0] });
    return c.body(null, 204);
  });
  return app;
}
