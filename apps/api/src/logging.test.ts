import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { requestLog } from './logging.ts';

afterEach(() => vi.restoreAllMocks());

describe('request log', () => {
  it('logs the route pattern, status and the error a sub-app onError handled', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    const sub = new Hono();
    sub.get('/:token', () => { throw Object.assign(new Error('boom'), { code: '23505', detail: 'Key (email)=(a@b.c)' }); });
    sub.onError((_error, c) => c.json({ message: 'gagal' }, 500));
    const app = new Hono();
    app.use('*', requestLog);
    app.route('/public/documents', sub);

    const res = await app.request('/public/documents/secret-token');
    expect(res.status).toBe(500);
    expect(res.headers.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/);
    const entry = JSON.parse(lines[0]!);
    expect(entry).toMatchObject({ level: 'error', method: 'GET', route: '/public/documents/:token', status: 500,
      requestId: res.headers.get('X-Request-Id'), error: { name: 'Error', code: '23505', message: 'boom' } });
    expect(lines[0]).not.toContain('secret-token');
    expect(lines[0]).not.toContain('a@b.c');
  });

  it('skips healthy health checks', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const app = new Hono();
    app.use('*', requestLog);
    app.get('/health', (c) => c.json({ status: 'ok' }));
    await app.request('/health');
    expect(log).not.toHaveBeenCalled();
  });
});

describe('client error reports', async () => {
  const { createClientErrorRoutes } = await import('./clientErrors.ts');
  const origin = 'https://meong-mms.org';
  const post = (app: Hono, body: unknown, from = origin) => app.request('/', { method: 'POST',
    headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('logs a valid report without the query string, and rejects other origins and bad bodies', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    const app = createClientErrorRoutes(origin, 3); // invalid bodies count too
    expect((await post(app, { kind: 'render', message: 'x is undefined', path: '/trf?search=Budi' })).status).toBe(204);
    expect(JSON.parse(lines[0]!)).toMatchObject({ source: 'client', kind: 'render', path: '/trf' });
    expect(lines[0]).not.toContain('Budi');
    expect((await post(app, { kind: 'render', message: 'x' }, 'https://evil.example')).status).toBe(403);
    expect((await post(app, { kind: 'other', message: 'x' })).status).toBe(400);
    expect((await post(app, { kind: 'error', message: 'x' })).status).toBe(204);
    expect((await post(app, { kind: 'error', message: 'x' })).status).toBe(429);
  });
});
