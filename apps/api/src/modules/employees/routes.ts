import { z } from 'zod';
import { normalizeIndonesianPhone, normalizeDepartment } from '@trf/shared';
import { HTTPException } from 'hono/http-exception';
import { relatedRoleAccounts } from '../employee-management/departmentTransfer.ts';
import { lockAdminAvailability } from '../users/adminGuard.ts';
import { protectedRoutes, jsonBody, found, uuid, type Database } from '../../http.ts';
import { requireRole } from '../../middleware/auth.ts';
import { employeeDTO } from '../trf/repository.ts';
import { writeAdminAudit } from '../../audit.ts';
import { rpc } from '../operations.ts';
import * as repo from './repository.ts';
const fields = z.object({ employee_name: z.string().trim().min(1).max(200), department: z.string().min(1).max(200),
  section: z.string().max(200), job_title: z.string().max(200), phone: z.string().trim().max(64)
    .refine((v) => !v || normalizeIndonesianPhone(v) !== null, 'Nomor WhatsApp tidak valid.')
    .transform((v) => v ? normalizeIndonesianPhone(v)! : '') }).strict();
const createInput = fields.extend({ employee_code: z.string().trim().min(1).max(100) });
const patch = fields.partial().refine((value) => Object.keys(value).length > 0, 'Tidak ada perubahan.');
export function createEmployeesRoutes(db: Database, origin: string) {
  const app = protectedRoutes(db, origin);
  // Active employee lists previously backed forms and lookups for every authenticated role.
  app.get('/', async (c) => c.json((await repo.list(db,c.get('actor'))).map(employeeDTO)));
  app.post('/', requireRole('HR', 'SUPER_ADMIN'), async (c) => {
    const input = await jsonBody(createInput, c.req);
    const row = await db.begin(async (tx) => {
      const created = found(await repo.create(tx, input));
      await writeAdminAudit(tx, c.get('actor'), 'EMPLOYEE', String(created.id), 'CREATE', null, created);
      return created;
    });
    return c.json(employeeDTO(row), 201);
  });
  app.put('/:id', requireRole('HR', 'SUPER_ADMIN'), async (c) => {
    const id = uuid(c.req.param('id'));
    const input = await jsonBody(patch, c.req);
    const row = await db.begin(async (tx) => {
      await lockAdminAvailability(tx);
      await tx`select id from public.employees where id=${id} for update`;
      const before = found(await repo.find(tx, id));
      if (input.department!==undefined && normalizeDepartment(input.department)!==normalizeDepartment(String(before.department))
        && (await relatedRoleAccounts(tx,[id],true)).length)
        throw new HTTPException(409,{message:'Transfer employee dengan akun role harus melalui Employee Management dan keputusan penugasan.'});
      const changed = found(await repo.update(tx, id, input));
      await writeAdminAudit(tx, c.get('actor'), 'EMPLOYEE', id, 'UPDATE', before, changed);
      return changed;
    });
    return c.json(employeeDTO(row));
  });
  app.delete('/:id', requireRole('HR', 'SUPER_ADMIN'), async (c) => {
    const id = uuid(c.req.param('id'));
    return c.json(await db.begin(async (tx) => {
      await rpc(tx, 'set_employee_management_active', { p_actor_user_id: c.get('actor').id,
        p_operation_key: `EMPLOYEE_MANAGEMENT:set_active:${crypto.randomUUID()}`, p_employee_id: id, p_is_active: false,
        p_remarks: 'Dinonaktifkan melalui DELETE /employees' });
      return { id };
    }));
  });
  return app;
}
