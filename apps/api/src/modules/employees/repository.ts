import type { Actor } from '../../middleware/auth.ts';
import { employeeScope } from '../trf/repository.ts';
import type { Connection } from '../trf/repository.ts';
export const list = (sql: Connection, actor: Actor) => sql`select id,user_id,employee_code,employee_name,employee_type,
  department,section,job_title,email,phone,point_of_hire,join_date::text,employee_level
  from public.employees where is_active=true and ${employeeScope(sql,actor)} order by employee_name,id`;
export const find = async (sql: Connection, id: string) => {
  const [row] = await sql`select * from public.employees where id=${id} for update`; return row;
};
export const create = async (sql: Connection, fields: Record<string, string>) => {
  const [row] = await sql`insert into public.employees ${sql(fields)} returning *`; return row;
};
export const update = async (sql: Connection, id: string, fields: Record<string, string>) => {
  const [row] = await sql`update public.employees set ${sql(fields)} where id=${id} returning *`; return row;
};
export const deactivate = async (sql: Connection, id: string) => {
  const [row] = await sql`update public.employees set is_active=false where id=${id} returning id`; return row;
};
/** Explicit employee mappings survive role changes; username fallback is only for legacy EMPLOYEE accounts. */
export const hasLinkedAccount = async (sql: Connection, employee: Record<string, unknown>) => {
  const [row] = await sql`select 1 as found from public.users u
    where u.employee_id=${String(employee.id)} or u.id=${(employee.user_id as string | null) ?? null}
      or (u.role='EMPLOYEE' and u.username=${String(employee.employee_code)}) limit 1`;
  return Boolean(row);
};
