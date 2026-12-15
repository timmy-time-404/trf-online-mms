import { afterEach, expect, it, vi } from 'vitest';
import { loadConfig, assertDeliveryRuntime } from './config.ts';
import { phoneVerificationEnforced } from './modules/phone-verification/routes.ts';
afterEach(() => vi.unstubAllEnvs());
it.each(['database', 'documents', 'token'] as const)('rejects production without the OTP worker prerequisite %s', (missing) => {
  expect(() => assertDeliveryRuntime('production', { database: true, documents: true, token: true, [missing]: false })).toThrow(/worker OTP/);
});
it('permits a configured production worker and isolated development without delivery', () => {
  expect(() => assertDeliveryRuntime('production', { database: true, documents: true, token: true })).not.toThrow();
  expect(() => assertDeliveryRuntime('test', { database: false, documents: false, token: false })).not.toThrow();
});
it.each([
  { NODE_ENV:'production',PHONE_VERIFICATION:'off',WA_MODE:'all' },
  { NODE_ENV:'production',PHONE_VERIFICATION:'required',WA_MODE:'allowlist' },
  { NODE_ENV:'production' },
])('rejects unsafe production configuration %j', (env) => {
  expect(() => loadConfig(env)).toThrow(/PHONE_VERIFICATION|required|WA_MODE/);
});
it('accepts protected production and ordinary development', () => {
  expect(loadConfig({NODE_ENV:'production',PHONE_VERIFICATION:'required',WA_MODE:'all'}).NODE_ENV).toBe('production');
  expect(loadConfig({NODE_ENV:'development'}).NODE_ENV).toBe('development');
});
it('cannot disable production OTP by changing the optional flag', () => {
  vi.stubEnv('NODE_ENV','production'); vi.stubEnv('PHONE_VERIFICATION','off');
  expect(phoneVerificationEnforced()).toBe(true);
});
