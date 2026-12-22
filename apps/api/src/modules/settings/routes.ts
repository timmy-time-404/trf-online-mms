import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { normalizeIndonesianPhone } from '@trf/shared';
import { writeAdminAudit } from '../../audit.ts';
import { found, jsonBody, protectedRoutes, uuid, type Database } from '../../http.ts';

const SETTINGS_ID = '00000000-0000-0000-0000-000000000001';
const DEMO_ROLES = ['EMPLOYEE', 'ADMIN_DEPT', 'HOD', 'HR', 'PM', 'GA'] as const;
const settingsInput = z.object({ temporaryPasswordDays: z.number().int('Isi dengan angka bulat.')
  .min(1, 'Minimal 1 hari.').max(30, 'Maksimal 30 hari.') }).strict();
const demoInput = z.object({
  phone: z.string().trim().max(30).transform((value, context) => {
    const phone = normalizeIndonesianPhone(value);
    if (!phone) context.addIssue({ code: 'custom', message: 'Nomor WhatsApp tidak valid.' });
    return phone ?? '';
  }),
  department: z.string().trim().min(1, 'Department wajib dipilih.').max(200),
}).strict();
const maskPhone = (phone: string | null) => phone ? `****${phone.slice(-4)}` : null;

async function overview(db: Database) {
  const [passwords] = await db`select s.temporary_password_days,s.updated_at,count(u.id)::int as waiting,
      count(u.id) filter (where u.temporary_password_set_at < now()-make_interval(days => s.temporary_password_days))::int as expired,
      min(u.temporary_password_set_at+make_interval(days => s.temporary_password_days))
        filter (where u.temporary_password_set_at >= now()-make_interval(days => s.temporary_password_days)) as next_expiry
    from public.app_settings s left join public.users u on u.is_active and u.must_change_password
    group by s.id`;
  // An account only counts when its owner is active too; login refuses the others.
  const roles = await db`select r.role,
      count(u.id) filter (where not u.is_demo)::int as real, count(u.id) filter (where u.is_demo)::int as demo
    from unnest(${[...DEMO_ROLES].slice(1)}::text[]) with ordinality r(role,position)
    left join public.users u on u.role=r.role and u.is_active
      and not exists (select 1 from public.employees e where e.id=u.account_employee_id and not e.is_active)
    group by r.role,r.position order by r.position`;
  const accounts = await db`select id,username,role,is_active,must_change_password from public.users where is_demo order by username`;
  const [owner] = await db`select phone,department from public.employees where is_demo order by created_at,id limit 1`;
  return {
    temporaryPassword: { days: passwords!.temporary_password_days, updatedAt: passwords!.updated_at,
      waiting: passwords!.waiting, expired: passwords!.expired, nextExpiry: passwords!.next_expiry },
    roles: roles.map((row) => ({ role: row.role, real: row.real, demo: row.demo })),
    demo: { phone: maskPhone(owner?.phone ?? null), department: owner?.department ?? null,
      accounts: accounts.map((row) => ({ id: row.id, username: row.username, role: row.role, isActive: row.is_active,
        mustChangePassword: row.must_change_password })) },
  };
}

/** Operational settings that used to need a developer. SUPER_ADMIN only; every change is audited. */
export function createSettingsRoutes(db: Database, origin: string) {
  const app = protectedRoutes(db, origin, ['SUPER_ADMIN']);
  app.get('/', async (c) => c.json(await overview(db)));

  app.put('/', async (c) => {
    const input = await jsonBody(settingsInput, c.req);
    await db.begin(async (tx) => {
      const [before] = await tx`select temporary_password_days from public.app_settings where id=${SETTINGS_ID} for update`;
      await tx`update public.app_settings set temporary_password_days=${input.temporaryPasswordDays},updated_at=now() where id=${SETTINGS_ID}`;
      await writeAdminAudit(tx, c.get('actor'), 'SETTING', SETTINGS_ID, 'UPDATE', before,
        { temporary_password_days: input.temporaryPasswordDays });
    });
    return c.json(await overview(db));
  });

  app.post('/temporary-passwords/renew', async (c) => {
    await db.begin(async (tx) => {
      const renewed = await tx`update public.users set temporary_password_set_at=now() where is_active and must_change_password returning id`;
      await writeAdminAudit(tx, c.get('actor'), 'SETTING', SETTINGS_ID, 'UPDATE', null, { temporary_passwords_renewed: renewed.length });
    });
    return c.json(await overview(db));
  });

  app.post('/demo-accounts', async (c) => {
    const actor = c.get('actor');
    const input = await jsonBody(demoInput, c.req);
    // Demo approvers can open real employee data, so their passwords are random, not the employee ID.
    const passwords = new Map(DEMO_ROLES.map((role) => [role as string, randomBytes(12).toString('base64url')]));
    const hashes = Object.fromEntries(await Promise.all([...passwords].map(async ([role, value]) => [role, await hash(value)])));
    const accounts = await db.begin(async (tx) => {
      const rows = await tx`select * from public.save_demo_accounts(${actor.id},${input.phone},${input.department},${tx.json(hashes)})`;
      for (const row of rows) await writeAdminAudit(tx, actor, 'USER', String(row.user_id), row.created ? 'CREATE' : 'ENABLE', null,
        { username: row.username, role: row.role, is_demo: true, password_reset: true });
      return rows;
    });
    return c.json({ credentials: accounts.map((row) => ({ username: row.username, role: row.role,
      temporaryPassword: passwords.get(String(row.role)) })) }, 201);
  });

  app.delete('/demo-accounts', async (c) => {
    const actor = c.get('actor');
    const rows = await db.begin(async (tx) => {
      const removed = await tx`select * from public.delete_demo_accounts(${actor.id})`;
      for (const row of removed) await writeAdminAudit(tx, actor, 'USER', String(row.user_id), row.deleted ? 'DELETE' : 'DEACTIVATE',
        { username: row.username, role: row.role, is_demo: true }, null);
      return removed;
    });
    return c.json({ deleted: rows.filter((row) => row.deleted).length, deactivated: rows.filter((row) => !row.deleted).length });
  });

  // Verification codes stay out of this list: their payload holds a login code.
  app.get('/whatsapp', async (c) => c.json((await db`select o.id,o.status,o.attempts,o.last_error,o.recipient_phone,o.created_at,o.sent_at,
      t.id as trf_id,t.trf_number from public.notification_outbox o left join public.trfs t on t.id=o.trf_id
    where o.template_key<>'PHONE_VERIFICATION' order by (o.status='FAILED') desc,o.created_at desc,o.id limit 50`)
    .map((row) => ({ id: row.id, status: row.status, attempts: row.attempts, note: row.last_error, phone: maskPhone(row.recipient_phone),
      createdAt: row.created_at, sentAt: row.sent_at, trfId: row.trf_id, trfNumber: row.trf_number }))));

  app.post('/whatsapp/:id/resend', async (c) => {
    const id = uuid(c.req.param('id'));
    await db.begin(async (tx) => {
      const before = found((await tx`select status,attempts,last_error from public.notification_outbox
        where id=${id} and template_key<>'PHONE_VERIFICATION' for update`)[0]);
      if (before.status === 'PENDING') throw new HTTPException(409, { message: 'Pesan ini masih dalam antrean pengiriman.' });
      // After a failure only the undelivered parts go out; resending a sent message repeats all of it.
      await tx`update public.notification_outbox set status='PENDING',attempts=0,next_attempt_at=now(),last_error=null,
        delivered_parts=case when status='FAILED' then delivered_parts else '{}'::text[] end where id=${id}`;
      await writeAdminAudit(tx, c.get('actor'), 'OUTBOX', id, 'UPDATE', before, { status: 'PENDING' });
    });
    return c.json({ success: true });
  });
  return app;
}
