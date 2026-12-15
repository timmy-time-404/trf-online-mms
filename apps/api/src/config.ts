import { z } from 'zod';

/** Environment is validated once at startup so misconfiguration fails fast. */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
});

export type Config = z.infer<typeof envSchema>;

export function assertDeliveryRuntime(mode: Config['NODE_ENV'], readiness: { database: boolean; documents: boolean; token: boolean }) {
  if (mode === 'production' && (!readiness.database || !readiness.documents || !readiness.token))
    throw new Error('Produksi memerlukan database, penyimpanan dokumen, dan token Fonnte agar worker OTP dapat berjalan.');
}

export function assertPhoneDeliveryConfiguration(env: NodeJS.ProcessEnv = process.env) {
  if (env.PHONE_VERIFICATION !== 'required' || env.WA_MODE !== 'all')
    throw new Error('Password awal Employee ID memerlukan PHONE_VERIFICATION=required dan WA_MODE=all. Jangan matikan OTP saat WhatsApp terganggu.');
}
// API_PORT wins over PORT so local tooling that injects PORT (e.g. for Vite) cannot move the API.
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const config = envSchema.parse({ ...env, PORT: env.API_PORT ?? env.PORT });
  if (config.NODE_ENV === 'production') assertPhoneDeliveryConfiguration(env);
  return config;
};
