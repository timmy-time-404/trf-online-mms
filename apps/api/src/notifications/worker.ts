import type { Database } from '../http.ts';
import { phoneCodeDeliverable } from '../modules/phone-verification/routes.ts';
import { normalizeIndonesianPhone, renderOutbox, type OutboxRow, type OutgoingMessage } from './render.ts';

export type SendWhatsApp = (target: string, message: OutgoingMessage) => Promise<void>;

type FonnteReply = { status: unknown; reason?: unknown; detail?: unknown; requestid?: unknown; id?: unknown };
const safeRequestId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  ? String(value) : typeof value === 'string' && /^\d{1,20}$/.test(value) ? value : undefined;
/** Known Fonnte reasons (docs.fonnte.com/api-send-message); other text is never copied to the log. */
const safeReason = (value: unknown) => {
  if (typeof value !== 'string') return undefined;
  const reason = value.toLowerCase();
  const known = ['url invalid', 'url unreachable', 'file format not supported', 'file size must under 4mb',
    'input invalid', 'insufficient quota', 'target invalid', 'token invalid', 'devices must belong to an account',
    'json format invalid'].find((entry) => reason.includes(entry));
  if (known) return known;
  if (/file.*(not supported|package|plan)|attachment.*(not supported|package|plan)/.test(reason))
    return 'attachment not supported by current plan';
  return undefined;
};

/** Fonnte REST API; the token never leaves the server (ADR-0008). */
export const fonnteSender = (token: string): SendWhatsApp => async (target, message) => {
  const form = new FormData();
  form.append('target', target);
  form.append('message', message.text);
  form.append('countryCode', '62');
  if (message.fileUrl) form.append('url', message.fileUrl);
  if (message.fileName) form.append('filename', message.fileName);
  const response = await fetch('https://api.fonnte.com/send', {
    method: 'POST', headers: { Authorization: token }, body: form, signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Fonnte HTTP ${response.status}`);
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('status' in body))
    throw new Error('Fonnte acknowledgement missing or invalid.');
  const reply = body as FonnteReply;
  const providerReason = safeReason(reply.reason) ?? safeReason(reply.detail);
  const unknownReason = typeof reply.reason === 'string' && reply.reason.trim() ? 'unrecognized reason' : 'reason not provided';
  const requestId = safeRequestId(reply.requestid);
  if (reply.status !== true || providerReason) {
    const kind = message.fileUrl ? 'attachment' : 'delivery';
    throw new Error(reply.status === false || providerReason
      ? `Fonnte rejected ${kind}: ${providerReason ?? unknownReason}${requestId ? ` (request ${requestId})` : ''}`
      : 'Fonnte acknowledgement missing or invalid.');
  }
  if (message.fileUrl) {
    const messageIds = Array.isArray(reply.id) ? reply.id.map(safeRequestId).filter((id): id is string => !!id).slice(0, 10) : [];
    const detail = typeof reply.detail === 'string'
      ? /^success! message (in queue|will be sent|pending)/i.exec(reply.detail)?.[0].toLowerCase()
        ?? 'accepted; delivery unconfirmed'
      : 'accepted; delivery unconfirmed';
    console.info('Fonnte attachment queued', { requestId: requestId ?? null, messageIds, detail });
  }
};

export interface WorkerOptions {
  send: SendWhatsApp;
  /**
   * `'all'` (production, `WA_MODE=all`): every valid number. Otherwise only these
   * normalized numbers; an empty set blocks everyone, which is the safe default.
   */
  allowlist: Set<string> | 'all';
  documentLink: (trfId: string, key: string, path: string) => string;
  batchSize?: number;
  maxAttempts?: number;
}

const LEASE_MINUTES = 10;
const backoffMinutes = (attempts: number) => Math.min(60, 2 ** attempts);

/**
 * Claims due rows with a short lease (FOR UPDATE SKIP LOCKED), sends outside the
 * transaction, then records the outcome. Accepted messages are recorded one by one, so
 * a retry sends only the rest. Delivery stays at-least-once if that record itself fails.
 */
export async function deliverDue(db: Database, options: WorkerOptions) {
  const { send, allowlist, documentLink, batchSize = 10, maxAttempts = 5 } = options;
  const rows = await db.begin(async (tx) => {
    const due = await tx<OutboxRow[]>`select id,trf_id,early_recall_id,recipient_phone,template_key,payload,attempts,delivered_parts
      from public.notification_outbox where status='PENDING' and next_attempt_at<=now()
      order by next_attempt_at,id limit ${batchSize} for update skip locked`;
    if (due.length) await tx`update public.notification_outbox
      set next_attempt_at=now()+make_interval(mins => ${LEASE_MINUTES}) where id in ${tx(due.map((r) => r.id))}`;
    return due;
  });
  const summary = { sent: 0, skipped: 0, retried: 0, failed: 0 };
  for (const row of rows) {
    const target = normalizeIndonesianPhone(row.recipient_phone);
    const skip = !target ? 'Nomor HP tidak tersedia atau tidak valid.'
      : allowlist !== 'all' && !allowlist.has(target) ? 'Nomor di luar allowlist pengembangan.' : null;
    if (skip) {
      await db`update public.notification_outbox set status='SKIPPED', last_error=${skip} where id=${row.id}`;
      summary.skipped++;
      continue;
    }
    try {
      if (row.template_key === 'PHONE_VERIFICATION' && !await phoneCodeDeliverable(db, row.payload, target!)) {
        await db`update public.notification_outbox set status='SKIPPED',last_error='Kode verifikasi sudah tidak berlaku. Minta kode baru.' where id=${row.id}`;
        summary.skipped++;
        continue;
      }
      const [trf] = row.trf_id ? await db<{ ga_documents: Record<string, unknown> | null }[]>`
        select ga_documents from public.trfs where id=${row.trf_id}` : [];
      const messages = renderOutbox(row, trf?.ga_documents ?? null, documentLink);
      let failure: unknown;
      for (const message of messages) {
        const part = message.documentKey ?? 'text';
        if (row.delivered_parts.includes(part)) continue;
        try {
          await send(target!, message);
        } catch (error) {
          // One rejected document must not hold back the others; without the main text, stop.
          if (!message.documentKey) throw error;
          failure ??= error;
          continue;
        }
        await db`update public.notification_outbox set delivered_parts=array_append(delivered_parts, ${part}::text) where id=${row.id}`;
      }
      if (failure) throw failure;
      // Fonnte accepts attachments into a queue; its send response does not prove delivery.
      const deliveryNote = messages.some((message) => message.fileUrl)
        ? 'Attachment accepted by provider; final delivery unverified.' : null;
      await db`update public.notification_outbox set status='SENT', sent_at=now(), attempts=attempts+1, last_error=${deliveryNote}
        where id=${row.id}`;
      summary.sent++;
    } catch (error) {
      const attempts = row.attempts + 1;
      const message = error instanceof Error ? error.message.slice(0, 500) : 'Unknown error';
      if (attempts >= maxAttempts) {
        await db`update public.notification_outbox set status='FAILED', attempts=${attempts}, last_error=${message} where id=${row.id}`;
        summary.failed++;
      } else {
        await db`update public.notification_outbox set attempts=${attempts}, last_error=${message},
          next_attempt_at=now()+make_interval(mins => ${backoffMinutes(attempts)}) where id=${row.id}`;
        summary.retried++;
      }
    }
  }
  return summary;
}

export function startOutboxWorker(db: Database, options: WorkerOptions, intervalMs = 15_000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await deliverDue(db, options);
      if (result.sent + result.skipped + result.retried + result.failed > 0) console.log('WhatsApp outbox', result);
    } catch (error) {
      console.error('WhatsApp outbox tick failed.', error instanceof Error ? error.name : error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
