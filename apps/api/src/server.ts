import { existsSync, readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig, assertDeliveryRuntime } from './config.ts';
import { openDatabase } from './db/connection.ts';
import { createDiskStorage } from './modules/documents/storage.ts';
import { DOCUMENT_LINK_TTL_MS, publicDocumentUrl } from './modules/documents/signing.ts';
import { normalizeIndonesianPhone } from './notifications/render.ts';
import { fonnteSender, startOutboxWorker } from './notifications/worker.ts';

const config = loadConfig();
const database = process.env.DB_HOST
  ? openDatabase({ max: Number(process.env.DB_POOL_MAX ?? 5), requestTimeouts: true })
  : undefined;
const origin = process.env.APP_ORIGIN;
if (database && (!origin || new URL(origin).origin !== origin)) {
  throw new Error('Configure APP_ORIGIN with the exact application origin.');
}

/** Optional secret file: missing or empty means the feature stays off. */
const readSecret = (path: string | undefined) =>
  path && existsSync(path) ? readFileSync(path, 'utf8').trim() : '';

const storage = process.env.DOCUMENTS_DIR ? createDiskStorage(process.env.DOCUMENTS_DIR) : undefined;
const documentSigningKey = readSecret(process.env.DOCUMENT_SIGNING_KEY_FILE);
if (storage && documentSigningKey.length < 32) throw new Error('Document signing key must be at least 32 characters.');
const fonnteToken = readSecret(process.env.FONNTE_TOKEN_FILE);
assertDeliveryRuntime(config.NODE_ENV, { database: !!database, documents: !!storage, token: !!fonnteToken });

const server = serve({ fetch: createApp(database, origin, { storage, documentSigningKey }).fetch, port: config.PORT }, (info) => {
  console.log(`API listening on http://localhost:${info.port}`);
});

// WhatsApp delivery runs on its own connection so it never queues behind HTTP requests.
const workerDb = database && storage && fonnteToken ? openDatabase({ requestTimeouts: true }) : undefined;
const stopWorker = workerDb ? startOutboxWorker(workerDb, {
  send: fonnteSender(fonnteToken),
  allowlist: process.env.WA_MODE === 'all' ? 'all'
    : new Set((process.env.WA_ALLOWLIST ?? '').split(',').map(normalizeIndonesianPhone).filter((n): n is string => !!n)),
  // origin is checked above whenever a database (and so this worker) exists.
  documentLink: (trfId, key, path) => publicDocumentUrl(origin!, documentSigningKey, {
    trfId, key, path, exp: Date.now() + DOCUMENT_LINK_TTL_MS }),
}) : undefined;
if (database && !workerDb) console.log('WhatsApp delivery disabled: Fonnte token not configured; outbox stays pending.');
if (workerDb) console.log(process.env.WA_MODE === 'all' ? 'WhatsApp delivery: all employees (WA_MODE=all).' : 'WhatsApp delivery: allowlist only.');

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  stopWorker?.();
  const deadline = setTimeout(() => process.exit(1), 10_000);
  deadline.unref();
  server.close(async (error) => {
    await Promise.all([database?.end(), workerDb?.end()]);
    clearTimeout(deadline);
    process.exit(error ? 1 : 0);
  });
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
