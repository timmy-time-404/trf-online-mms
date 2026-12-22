import { randomUUID } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';

type Fields = Record<string, unknown>;
/** One JSON line per event on stdout; journald keeps it (docs/deployment.md). */
export const logLine = (fields: Fields) => console.log(JSON.stringify({ t: new Date().toISOString(), ...fields }));

/** Name, Postgres code and a capped message. Never the error `detail`, which can hold row values. */
export function errorFields(error: unknown) {
  if (!(error instanceof Error)) return { name: 'UnknownError' };
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  return { name: error.name, ...(code ? { code } : {}), message: error.message.slice(0, 300) };
}

/**
 * Access log with a request ID, echoed as `X-Request-Id` so a user can quote it.
 * Logs the route pattern (`/public/documents/:token`), not the path, so signed tokens
 * and IDs in query strings stay out of the log. Healthy health checks are skipped.
 */
export const requestLog: MiddlewareHandler = async (c, next) => {
  const requestId = randomUUID();
  const started = performance.now();
  c.header('X-Request-Id', requestId);
  await next();
  const status = c.res.status;
  if (c.req.path.startsWith('/health') && status < 400) return;
  const actor = (c as Context<{ Variables: { actor?: { id: string } } }>).get('actor');
  // After next(), Hono restores this middleware's route index; use the final matched route.
  logLine({ level: status >= 500 ? 'error' : 'info', requestId, method: c.req.method, route: routePath(c, -1),
    status, ms: Math.round(performance.now() - started), ...(actor ? { actor: actor.id } : {}),
    ...(c.error ? { error: errorFields(c.error) } : {}) });
};
