import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { businessDate, TRF_STATUSES } from '@trf/shared';
import { etag, expectedVersion } from './concurrency.ts';
import { requireRole, requireSession, type AuthEnv } from '../../middleware/auth.ts';
import type { openDatabase } from '../../db/connection.ts';
import { createTRFService } from './service.ts';
import { createWorkflowService } from './workflowService.ts';

/** Same day `months` later (negative for earlier), clamped to the month's last day. */
export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d!, last));
  return target.toISOString().slice(0, 10);
}

export function createTRFRoutes(db: ReturnType<typeof openDatabase>, origin: string) {
  const app = new Hono<AuthEnv>();
  const service = createTRFService(db);
  const workflow = createWorkflowService(db);
  app.use('*', requireSession(db));
  app.use('*', async (c, next) => {
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('Origin') !== origin) return c.json({ message: 'Origin tidak diizinkan.' }, 403);
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ message: 'Data TRF terlalu besar.' }, 413) }));
  const validateId: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const id = c.req.param('id') ?? '';
    const namedRead = c.req.method === 'GET' && ['context', 'queue', 'summary'].includes(id) && c.req.path.endsWith('/' + id);
    if (!namedRead && !z.uuid().safeParse(id).success) return c.json({ message: 'ID TRF tidak valid.' }, 400);
    await next();
  };
  app.use('/:id/*', validateId);
  app.use('/:id', validateId);
  const body = async (request: { json: () => Promise<unknown> }) => {
    try { return await request.json(); } catch { throw new HTTPException(400, { message: 'JSON tidak valid.' }); }
  };
  // Q4: finished TRFs from the last 12 months by default; `?from=YYYY-MM-DD` or `?from=all` for more.
  app.get('/', async (c) => {
    const from = c.req.query('from');
    if (from !== undefined && from !== 'all' && !z.iso.date().safeParse(from).success)
      return c.json({ message: 'Parameter from harus berupa tanggal (YYYY-MM-DD) atau all.' }, 400);
    const page = Number(c.req.query('page') ?? '1');
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return c.json({ message: 'Parameter page tidak valid.' },400);
    const status = c.req.query('status');
    if (status && !TRF_STATUSES.includes(status as typeof TRF_STATUSES[number])) return c.json({ message: 'Status tidak valid.' },400);
    const search = c.req.query('search')?.trim();
    if (search && search.length > 100) return c.json({ message: 'Pencarian terlalu panjang.' },400);
    const result=await service.list(c.get('actor'),page,status,search,from === 'all' ? undefined : from ?? addMonths(businessDate(), -12));
    c.header('ETag',`"${createHash('sha256').update(JSON.stringify(result)).digest('hex')}"`);
    return c.json(result);
  });
  app.get('/summary', async (c) => {
    const from = c.req.query('from');
    if (from !== undefined && from !== 'all' && !z.iso.date().safeParse(from).success)
      return c.json({ message: 'Parameter from tidak valid.' },400);
    return c.json(await service.summary(c.get('actor'),from === 'all' ? undefined : from ?? addMonths(businessDate(),-12)));
  });
  app.get('/context', async (c) => c.json(await service.context(c.get('actor'))));
  app.get('/queue', async (c) => c.json(await workflow.queue(c.get('actor'))));
  app.get('/:id', async (c) => { const item=await service.detail(c.get('actor'),c.req.param('id')); c.header('ETag',etag(item.version)); return c.json(item); });
  app.post('/', requireRole('EMPLOYEE', 'SUPER_ADMIN'), async (c) => {
    const key = c.req.header('Idempotency-Key') ?? null;
    if (key !== null && !z.uuid().safeParse(key).success) return c.json({ message: 'Idempotency-Key harus berupa UUID.' }, 400);
    const { trf, replayed } = await service.create(c.get('actor'), await body(c.req), expectedVersion(c.req.header('If-Match')), key);
    return c.json(trf, replayed ? 200 : 201);
  });
  app.put('/:id', requireRole('EMPLOYEE', 'SUPER_ADMIN'), async (c) => c.json(await service.change(c.get('actor'), c.req.param('id'), await body(c.req), false, expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/resubmit', requireRole('EMPLOYEE', 'SUPER_ADMIN'), async (c) => c.json(await service.change(c.get('actor'), c.req.param('id'), await body(c.req), true, expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/submit', async (c) => c.json(await service.change(c.get('actor'),c.req.param('id'),await body(c.req),true,expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/cancel', async (c) => c.json(await service.cancel(c.get('actor'),c.req.param('id'),await body(c.req),expectedVersion(c.req.header('If-Match')))));
  app.delete('/:id', async (c) => c.json(await service.remove(c.get('actor'), c.req.param('id'),expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/verify', requireRole('ADMIN_DEPT'), async (c) => c.json(await workflow.act(c.get('actor'), c.req.param('id'), 'verify', await body(c.req),expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/approve', requireRole('HOD', 'HR', 'PM'), async (c) => c.json(await workflow.act(c.get('actor'), c.req.param('id'), 'approve', await body(c.req),expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/reject', requireRole('ADMIN_DEPT', 'HOD', 'HR', 'PM', 'GA', 'SUPER_ADMIN'), async (c) => c.json(await workflow.act(c.get('actor'), c.req.param('id'), 'reject', await body(c.req),expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/revise', requireRole('ADMIN_DEPT', 'HOD', 'HR', 'PM', 'GA', 'SUPER_ADMIN'), async (c) => c.json(await workflow.act(c.get('actor'), c.req.param('id'), 'revise', await body(c.req),expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/edit-approve', requireRole('HR', 'GA'), async (c) => c.json(await workflow.act(c.get('actor'), c.req.param('id'), 'edit-approve', await body(c.req),expectedVersion(c.req.header('If-Match')))));
  app.post('/:id/process', requireRole('GA'), async (c) => c.json(await workflow.act(c.get('actor'), c.req.param('id'), 'process', await body(c.req),expectedVersion(c.req.header('If-Match')))));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ message: error.message }, error.status);
    return c.json({ message: 'Permintaan TRF gagal. Silakan coba kembali.' }, 500);
  });
  return app;
}
