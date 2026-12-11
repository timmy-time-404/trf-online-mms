import { afterEach, expect, it, vi } from 'vitest';
import { loadConfig } from './config.ts';
import { phoneVerificationEnforced } from './modules/phone-verification/routes.ts';
afterEach(() => vi.unstubAllEnvs());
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
