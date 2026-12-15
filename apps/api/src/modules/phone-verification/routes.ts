import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { jsonBody, protectedRoutes, type Database } from '../../http.ts';
import { normalizeIndonesianPhone } from '../../notifications/render.ts';
import type { Connection } from '../trf/repository.ts';
import { employeeAccountActive } from '../users/repository.ts';

/**
 * Q6b: an employee confirms their WhatsApp number with a code sent to it, at first login and
 * again whenever the number changes. Always enforced in production; development may enable
 * PHONE_VERIFICATION=required explicitly because most test numbers cannot receive WhatsApp.
 */
export const phoneVerificationEnforced = () => process.env.NODE_ENV === 'production' || process.env.PHONE_VERIFICATION === 'required';
const CODE_MINUTES = 5;
const MAX_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
const MAX_PER_HOUR = 5;

const mask = (phone: string) => `${phone.slice(0, 4)}****${phone.slice(-3)}`;
const codeHash = (userId: string, code: string) => createHash('sha256').update(`${userId}:${code}`).digest();

/**
 * The number last confirmed by this login since its temporary password was issued. Selected
 * as a column, so the session middleware reads it in the same query.
 */
export const confirmedSinceTemporaryPassword = (db: Connection) => db`(select v.phone from public.phone_verification_codes v
  where v.user_id=u.id and v.verified_at>=coalesce(u.temporary_password_set_at,'-infinity'::timestamptz)
  order by v.verified_at desc limit 1)`;
/**
 * Whether this login must confirm the number. A temporary password is the guessable employee
 * ID (D17), and one employee may have several logins (D20), so a number confirmed through
 * another login does not let this one replace its temporary password.
 */
export const needsPhoneCode = (phone: string | null, verified: string | null, mustChange: boolean, confirmedSince: string | null) =>
  !!phone && (verified !== phone || (mustChange && confirmedSince !== phone));

/** Account ownership is independent of the editable login name. */
async function phoneOnFile(db: Connection, userId: string) {
  const [row] = await db<{ phone: string | null; phone_verified: string | null; must_change_password: boolean;
    confirmed_since: string | null }[]>`
    select e.phone,e.phone_verified,u.must_change_password,${confirmedSinceTemporaryPassword(db)} as confirmed_since
    from public.users u
    join public.employees e on e.id=coalesce(u.employee_id,(select id from public.employees where user_id=u.id limit 1),
      u.account_employee_id)
    where u.id=${userId}`;
  if (!row) return undefined;
  const phone = normalizeIndonesianPhone(row.phone);
  return { phone, mustChange: row.must_change_password,
    needsCode: needsPhoneCode(phone, row.phone_verified, row.must_change_password, row.confirmed_since) };
}
/**
 * The number to verify, or null when nothing is needed: no linked employee, no valid
 * number to send to, or this login already confirmed this exact number.
 */
export async function pendingPhone(db: Connection, userId: string) {
  const found = await phoneOnFile(db, userId);
  return found?.needsCode ? found.phone : null;
}

/** Revalidate queued codes immediately before delivery; older queue entries require a new code. */
export async function phoneCodeDeliverable(db: Connection, payload: Record<string, unknown>, recipient: string) {
  const id = z.uuid().safeParse(payload.verificationId);
  if (!id.success || typeof payload.code !== 'string' || !/^\d{6}$/.test(payload.code)) return false;
  const [code] = await db<{ user_id: string; phone: string; code_hash: string }[]>`
    select v.user_id,v.phone,v.code_hash from public.phone_verification_codes v
    join public.users u on u.id=v.user_id
    where v.id=${id.data} and v.verified_at is null and v.expires_at>now() and v.attempts<${MAX_ATTEMPTS}
      and u.is_active=true and ${employeeAccountActive(db)}
      and v.id=(select latest.id from public.phone_verification_codes latest
        where latest.user_id=v.user_id order by latest.created_at desc,latest.id desc limit 1)`;
  return !!code && code.phone === recipient
    && code.code_hash === codeHash(code.user_id, payload.code).toString('hex')
    && await pendingPhone(db, code.user_id) === code.phone;
}
/** Extra fields for the session user, so the UI can route to the verification page. */
export async function phoneStatus(db: Connection, userId: string) {
  if (!phoneVerificationEnforced()) return { phoneVerificationRequired: false };
  const found = await phoneOnFile(db, userId);
  if (found?.needsCode && found.phone) return { phoneVerificationRequired: true, phoneToVerify: mask(found.phone) };
  // The first password is the employee ID (D17): without a number to confirm it with, only HR can unlock the login.
  if (found && !found.phone && found.mustChange) return { phoneVerificationRequired: true, phoneMissing: true };
  return { phoneVerificationRequired: false };
}

export function createPhoneVerificationRoutes(db: Database, origin: string) {
  const app = protectedRoutes(db, origin, undefined, 4096, true, true);

  app.post('/send', async (c) => {
    const actor = c.get('actor');
    return db.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${`phone-verification:${actor.id}`},0))`;
      const phone = await pendingPhone(tx, actor.id);
      if (!phone) return c.json({ message: 'Nomor WhatsApp sudah terverifikasi atau belum tercatat. Hubungi HR bila nomor salah.' }, 409);
      const [recent] = await tx<{ last_seconds: number | null; last_hour: number }[]>`
        select extract(epoch from now()-max(created_at))::int as last_seconds,
          count(*) filter (where created_at > now()-interval '1 hour')::int as last_hour
        from public.phone_verification_codes where user_id=${actor.id}`;
      if ((recent?.last_seconds ?? Infinity) < RESEND_SECONDS) return c.json({ message: `Tunggu ${RESEND_SECONDS} detik sebelum meminta kode baru.` }, 429);
      if ((recent?.last_hour ?? 0) >= MAX_PER_HOUR) return c.json({ message: 'Terlalu banyak permintaan kode. Coba lagi dalam 1 jam.' }, 429);
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const [verification] = await tx`insert into public.phone_verification_codes(user_id,phone,code_hash,expires_at)
        values (${actor.id},${phone},${codeHash(actor.id, code).toString('hex')},now()+make_interval(mins => ${CODE_MINUTES})) returning id`;
      await tx`insert into public.notification_outbox(recipient_phone,template_key,payload)
        values (${phone},'PHONE_VERIFICATION',${tx.json({ code, minutes: CODE_MINUTES, verificationId: verification!.id })})`;
      return c.json({ sentTo: mask(phone), expiresInMinutes: CODE_MINUTES });
    });
  });

  app.post('/confirm', async (c) => {
    const actor = c.get('actor');
    const { code } = await jsonBody(z.object({ code: z.string().regex(/^\d{6}$/, 'Kode terdiri dari 6 angka.') }).strict(), c.req);
    return db.begin(async (tx) => {
      const [latest] = await tx<{ id: string; phone: string; code_hash: string; attempts: number; expired: boolean }[]>`
        select id,phone,code_hash,attempts,expires_at<=now() as expired from public.phone_verification_codes
        where user_id=${actor.id} and verified_at is null order by created_at desc limit 1 for update`;
      if (!latest || latest.expired) return c.json({ message: 'Kode sudah kedaluwarsa. Minta kode baru.' }, 400);
      if (latest.attempts >= MAX_ATTEMPTS) return c.json({ message: 'Terlalu banyak kode salah. Minta kode baru.' }, 429);
      if (!timingSafeEqual(Buffer.from(latest.code_hash, 'hex'), codeHash(actor.id, code))) {
        await tx`update public.phone_verification_codes set attempts=attempts+1 where id=${latest.id}`;
        return c.json({ message: 'Kode salah.' }, 400);
      }
      // The number may have changed after the code was sent; then this code proves nothing.
      if (await pendingPhone(tx, actor.id) !== latest.phone) return c.json({ message: 'Nomor WhatsApp berubah. Minta kode baru.' }, 409);
      await tx`update public.phone_verification_codes set verified_at=now() where id=${latest.id}`;
      await tx`update public.employees set phone_verified=${latest.phone}
        where id=(select coalesce(u.employee_id,(select id from public.employees where user_id=u.id limit 1),
          u.account_employee_id) from public.users u where u.id=${actor.id})`;
      return c.json({ verified: true });
    });
  });
  return app;
}
