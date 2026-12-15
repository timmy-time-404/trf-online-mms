import { HTTPException } from 'hono/http-exception';
import type { Connection } from '../trf/repository.ts';
import { employeeAccountActive } from './repository.ts';

// Must match the lock in set_employee_management_active (migration 0022).
export async function lockAdminAvailability(sql: Connection) {
  await sql`select pg_advisory_xact_lock(715204441765)`;
}

export async function assertAdminRemains(sql: Connection, userId: string, removing: boolean) {
  if (!removing) return;
  const [target] = await sql`select 1 from public.users u where u.id=${userId}
    and u.role='SUPER_ADMIN' and u.is_active=true and ${employeeAccountActive(sql)}`;
  if (!target) return;
  const [row] = await sql`select count(*)::int as total from public.users u
    where u.role='SUPER_ADMIN' and u.is_active=true and ${employeeAccountActive(sql)}`;
  if (Number(row?.total) <= 1) throw new HTTPException(409, {
    message: 'SUPER_ADMIN aktif terakhir tidak dapat dinonaktifkan atau diturunkan. Aktifkan SUPER_ADMIN lain dahulu.',
  });
}

/** Check the resulting identity inside the same transaction, before committing a user patch. */
export async function assertAdminAvailable(sql: Connection) {
  const [row] = await sql`select 1 from public.users u
    where u.role='SUPER_ADMIN' and u.is_active=true and ${employeeAccountActive(sql)} limit 1`;
  if (!row) throw new HTTPException(409, {
    message: 'Perubahan ini menghilangkan SUPER_ADMIN aktif terakhir. Aktifkan SUPER_ADMIN lain dahulu.',
  });
}
