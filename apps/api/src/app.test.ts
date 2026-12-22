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
      return Promise.resolve(parts.join('').includes('has_function_privilege') ? [{allowed:true}] : []);
    }) as unknown as Database;
    const app = createApp(database);
    expect((await app.request('/health')).status).toBe(200);
    expect((await app.request('/health/ready')).status).toBe(200);
    const schemaChecks=queries.join('\n');
    for (const required of ['public.users','public.app_sessions','public.trfs','created_by_user_id','public.employee_management_audit',
      'public.require_independent_employee_reviewer','public.status_history','review_context'])
      expect(schemaChecks).toContain(required);
  });

  it.each([
    ['public.trfs','permission denied for table trfs'],
    ['public.trfs','relation public.trfs does not exist'],
    ['public.employee_management_audit','permission denied for table employee_management_audit'],
    ['created_by_user_id','column created_by_user_id does not exist'],
    ['require_independent_employee_reviewer','function require_independent_employee_reviewer does not exist'],
    ['review_context','column review_context does not exist'],
  ])(
    'keeps liveness up while readiness rejects %s: %s', async (target,message) => {
    const database = ((parts: TemplateStringsArray) => parts.join('').includes(target)
      ? Promise.reject(new Error(message))
      : Promise.resolve([])) as unknown as Database;
    const app = createApp(database);
    expect((await app.request('/health')).status).toBe(200);
    expect((await app.request('/health/ready')).status).toBe(503);
  });

  it('rejects readiness when the runtime cannot execute the review routine', async () => {
    const database = ((parts: TemplateStringsArray) => Promise.resolve(parts.join('').includes('has_function_privilege')
      ? [{allowed:false}] : [])) as unknown as Database;
    expect((await createApp(database).request('/health/ready')).status).toBe(503);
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
