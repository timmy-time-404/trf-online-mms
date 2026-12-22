import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { userRoleSchema } from '@trf/shared';
import { found, type Database } from '../../http.ts';
import { writeAdminAudit } from '../../audit.ts';
import type { Actor } from '../../middleware/auth.ts';
import type { Connection } from '../trf/repository.ts';
import * as repo from './repository.ts';
import { assertAdminAvailable, assertAdminRemains, lockAdminAvailability } from './adminGuard.ts';

export const userInput = z.object({ username: z.string().trim().min(1).max(128), email: z.email().max(254),
  role: userRoleSchema, department: z.string().max(200).nullable().optional(), employee_id: z.uuid().nullable().optional(),
  account_employee_id: z.uuid().nullable().optional() }).strict();
export const userPatch = userInput.partial().refine((input) => Object.keys(input).length > 0, 'Tidak ada perubahan.');
async function assertRolePrerequisites(db: Connection, final: { role: z.output<typeof userRoleSchema>;
  department?: string | null; employee_id?: string | null; account_employee_id?: string | null }, userId?: string) {
  if (final.role === 'HOD' || final.role === 'ADMIN_DEPT') {
    if (!final.department?.trim()) throw new HTTPException(400, {
      message: 'Department wajib diisi untuk akun HOD atau ADMIN_DEPT.',
    });
  }
  if (final.role !== 'EMPLOYEE') {
    if (final.employee_id) throw new HTTPException(400, { message: 'Pemetaan employee hanya untuk role EMPLOYEE.' });
    if (!final.account_employee_id && final.role !== 'SUPER_ADMIN')
      throw new HTTPException(400, { message: 'Pilih Employee pemilik akun role (PIC). Satu akun hanya untuk satu orang.' });
    if (final.account_employee_id) {
      const [owner] = await db`select id,is_active,employee_code from public.employees where id=${final.account_employee_id} for share`;
      if (!owner?.is_active) throw new HTTPException(400, { message: 'PIC harus Employee aktif yang terdaftar.' });
      return owner;
    }
    return;
  }
  if (final.account_employee_id && final.account_employee_id !== final.employee_id)
    throw new HTTPException(400, { message: 'Pemilik akun EMPLOYEE harus karyawan yang sama.' });
  if (!userId) throw new HTTPException(400, { message: 'Buat akun EMPLOYEE melalui onboarding di halaman Employees.' });
  if (!final.employee_id) throw new HTTPException(400, { message: 'Akun EMPLOYEE harus terhubung ke employee yang sah.' });
  const { employee, claim } = await repo.employeeMapping(db, final.employee_id, userId);
  if (!employee || !employee.is_active || employee.user_id !== userId || claim)
    throw new HTTPException(400, { message: 'Pemetaan EMPLOYEE tidak aktif atau sudah terhubung ke akun lain. Gunakan onboarding HR.' });
}
export const createUsersService = (db: Database) => ({
  list: async () => (await repo.list(db)).map(repo.dto),
  create: async (actor: Actor, input: z.output<typeof userInput>) => {
    return db.begin(async (tx) => {
      const owner = await assertRolePrerequisites(tx, input);
      const temporaryPassword = owner ? String(owner.employee_code) : randomBytes(18).toString('base64url');
      const passwordHash = await hash(temporaryPassword);
      const user = found(await repo.insert(tx, input, passwordHash));
      await writeAdminAudit(tx, actor, 'USER', String(user.id), 'CREATE', null, user);
      return { user: repo.dto(user), temporaryPassword };
    });
  },
  update: async (actor: Actor, id: string, input: z.output<typeof userPatch>) => db.begin(async (tx) => {
    await lockAdminAvailability(tx);
    const before = found(await repo.find(tx, id, true));
    if (input.account_employee_id !== undefined && input.account_employee_id !== before.account_employee_id)
      throw new HTTPException(409, { message: 'PIC akun yang sudah ada tidak dapat dipindahkan. Nonaktifkan akun lama dan buat akun role baru untuk PIC pengganti.' });
    const final = { role: input.role ?? before.role, department: input.department === undefined ? before.department : input.department,
      employee_id: input.employee_id === undefined ? before.employee_id : input.employee_id,
      account_employee_id: input.account_employee_id === undefined ? before.account_employee_id : input.account_employee_id };
    if (before.is_demo && final.role !== before.role)
      throw new HTTPException(409, { message: 'Role akun demo tidak dapat diubah. Buat akun role baru untuk PIC yang sebenarnya.' });
    if (before.role === 'EMPLOYEE' && final.role !== 'EMPLOYEE')
      throw new HTTPException(400, { message: 'Perubahan role akun EMPLOYEE harus melalui pengelolaan employee.' });
    if (before.role === 'SUPER_ADMIN' && before.is_active && final.role !== 'SUPER_ADMIN') await assertAdminRemains(tx, id, true);
    await assertRolePrerequisites(tx, final, id);
    if (input.username !== undefined) {
      const [collision] = await tx`select 1 from public.employees e where starts_with(${input.username},e.employee_code || '.')
        and e.id is distinct from (select account_employee_id from public.users where id=${id}) limit 1`;
      if (collision) throw new HTTPException(409, { message: 'Username menyerupai akun employee lain. Gunakan nama login yang berbeda.' });
    }
    const user = found(await repo.update(tx, id, input));
    if (before.account_employee_id !== user.account_employee_id || before.role !== user.role || before.department !== user.department)
      await tx`update public.app_sessions set revoked_at=now(),revoke_reason='ACCOUNT_ASSIGNMENT_CHANGED' where user_id=${id} and revoked_at is null`;
    if (before.role === 'SUPER_ADMIN' && before.is_active) await assertAdminAvailable(tx);
    await writeAdminAudit(tx, actor, 'USER', id, 'UPDATE', before, user);
    return repo.dto(user);
  }),
  active: (actor: Actor, id: string, enabled: boolean) => db.begin(async (tx) => {
    await lockAdminAvailability(tx);
    // Employee management locks employees before users; keep that order to avoid a deadlock.
    const employees = enabled ? await repo.lockLinkedEmployees(tx,id) : [];
    const before = found(await repo.find(tx, id, true));
    if (employees.some(employee => !employee.is_active)) throw new HTTPException(409, {
      message: 'Employee masih nonaktif. Aktifkan melalui pengelolaan employee terlebih dahulu.',
    });
    await assertAdminRemains(tx, id, !enabled && before.role === 'SUPER_ADMIN');
    const user = found(await repo.active(tx, id, enabled));
    await writeAdminAudit(tx, actor, 'USER', id, enabled ? 'ENABLE' : 'DEACTIVATE', before, user);
    return repo.dto(user);
  }),
  resetPassword: async (actor: Actor, id: string) => {
    const temporaryPassword = randomBytes(12).toString('base64url');
    const passwordHash = await hash(temporaryPassword);
    return db.begin(async (tx) => {
      const user = found(await repo.find(tx, id));
      await tx`select public.reset_role_account_password(${actor.id},${id},${passwordHash})`;
      await writeAdminAudit(tx, actor, 'USER', id, 'UPDATE', null, { username: user.username, password_reset: true });
      return { username: user.username, temporaryPassword };
    });
  },
});
