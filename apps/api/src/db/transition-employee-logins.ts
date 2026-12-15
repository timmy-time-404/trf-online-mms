import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import { lockAdminAvailability } from '../modules/users/adminGuard.ts';

export interface LoginChange { userId: string; employeeId: string; employeeCode: string; previousUsername: string; username: string }
export interface LoginTransition {
  database: string; target: { host: string; port: number; clusterId: string; databaseOid: string };
  actorId: string; changes: LoginChange[]; digest: string;
}

/** Caller commits only an explicitly reviewed plan; a preview must roll back this transaction. */
export async function transitionEmployeeLogins(tx: postgres.TransactionSql, actorUsername: string,
  employeeCodes: string[], endpoint: {host: string; port: number}): Promise<LoginTransition> {
  if (!employeeCodes.length || new Set(employeeCodes).size !== employeeCodes.length
    || employeeCodes.some(code => !/^\d{7}$/.test(code))) throw new Error('Pilih Employee ID unik yang masing-masing tepat 7 digit.');
  await lockAdminAvailability(tx);
  // Match authentication's employee-before-user lock order. The CLI uses a privileged operator connection.
  const employees = await tx`select id,employee_code,employee_name,user_id,is_active from public.employees
    where employee_code in ${tx(employeeCodes)} order by id for update`;
  if (employees.length !== employeeCodes.length) throw new Error('Employee pada daftar transisi tidak ditemukan seluruhnya.');
  const users = await tx`select u.id,u.username,u.role,u.employee_id,u.account_employee_id,u.is_active,u.must_change_password
    from public.users u where u.id in ${tx(employees.map(e => String(e.user_id ?? '00000000-0000-0000-0000-000000000000')))}
    or u.username=${actorUsername} order by u.id for update`;
  const actor = users.find(u => u.username===actorUsername);
  if (!actor || actor.role!=='SUPER_ADMIN' || actor.is_active!==true || actor.must_change_password!==false)
    throw new Error('Aktor harus SUPER_ADMIN aktif yang sudah mengganti password awal.');
  if ((await tx`select 1 from public.employees where is_active=false and
    (id=${actor.account_employee_id} or id=${actor.employee_id} or user_id=${actor.id}) limit 1`).length)
    throw new Error('Employee pemilik aktor tidak aktif.');
  const changes: LoginChange[] = [];
  await tx`select pg_advisory_xact_lock(174231,5)`;
  for (const employee of employees.sort((a,b) => String(a.employee_code).localeCompare(String(b.employee_code)))) {
    const user = users.find(u => u.id===employee.user_id);
    if (!user || !employee.is_active || !user.is_active || user.role!=='EMPLOYEE' || user.employee_id!==employee.id
      || user.account_employee_id!==employee.id || user.username!==employee.employee_code || !user.must_change_password)
      throw new Error('Daftar hanya boleh berisi akun primer Employee aktif dengan username bawaan numerik dan password awal.');
    if ((await tx`select 1 from public.app_sessions where user_id=${user.id} limit 1`).length
      || (await tx`select 1 from public.app_login_attempts where user_id=${user.id} and succeeded=true limit 1`).length)
      throw new Error('Akun pernah dipakai; siapkan transisi dan pemberitahuan tersendiri.');
    const [allocated] = await tx`select public.allocate_employee_login(${employee.employee_name},${employee.employee_code}) as username`;
    const change = { userId: String(user.id), employeeId: String(employee.id), employeeCode: String(employee.employee_code),
      previousUsername: String(user.username), username: String(allocated!.username) };
    await tx`update public.users set username=${change.username} where id=${user.id}`;
    await tx`insert into public.admin_audit(actor_user_id,entity,entity_id,action,before_data,after_data)
      values (${actor.id},'USER',${user.id},'UPDATE',jsonb_build_object('username',${change.previousUsername}::text),
        jsonb_build_object('username',${change.username}::text,'source','EMPLOYEE_LOGIN_TRANSITION'))`;
    changes.push(change);
  }
  // A cloned database can retain user IDs and its name; bind approval to the actual cluster and connection too.
  const [database] = await tx`select current_database() as name,system_identifier::text as cluster_id,
    (select oid::text from pg_database where datname=current_database()) as database_oid from pg_control_system()`;
  const target = { ...endpoint, clusterId: String(database!.cluster_id), databaseOid: String(database!.database_oid) };
  const plan = { database: String(database!.name), target, actorId: String(actor.id), changes };
  return { ...plan, digest: createHash('sha256').update(JSON.stringify(plan)).digest('hex') };
}
