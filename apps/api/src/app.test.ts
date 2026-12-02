import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import type { openDatabase } from './db/connection.ts';

type Database = ReturnType<typeof openDatabase>;

describe('api skeleton', () => {
  it('reports health', async () => {
    const res = await createApp().request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('checks runtime auth and TRF schema before reporting readiness', async () => {
    const queries: string[] = [];
    const database = ((parts: TemplateStringsArray) => {
      queries.push(parts.join(''));
      return Promise.resolve([]);
    }) as unknown as Database;
    const app = createApp(database);
    expect((await app.request('/health')).status).toBe(200);
    expect((await app.request('/health/ready')).status).toBe(200);
    expect(queries).toHaveLength(4);
    expect(queries[1]).toContain('public.users');
    expect(queries[2]).toContain('public.app_sessions');
    expect(queries[3]).toContain('public.trfs');
  });

  it.each(['permission denied for table trfs', 'relation public.trfs does not exist'])(
    'keeps liveness up while readiness rejects %s', async (message) => {
    const database = ((parts: TemplateStringsArray) => parts.join('').includes('public.trfs')
      ? Promise.reject(new Error(message))
      : Promise.resolve([])) as unknown as Database;
    const app = createApp(database);
    expect((await app.request('/health')).status).toBe(200);
    expect((await app.request('/health/ready')).status).toBe(503);
  });

  it('bounds a stalled database readiness request', async () => {
    const database = (() => new Promise(() => {})) as unknown as Database;
    const started = Date.now();
    expect((await createApp(database).request('/health/ready')).status).toBe(503);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('rejects an invalid port at startup', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow();
  });
});
