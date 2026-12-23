import { hash } from '@node-rs/argon2';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { normalizeIndonesianPhone } from '@trf/shared';
import { jsonBody, parse, protectedRoutes, type Database } from '../../http.ts';
import { actionBody, date, optionalText, requireChangedPassword, rpc, text } from '../operations.ts';
import { relatedRoleAccounts, prepareDepartmentTransfer, applyDepartmentTransfer } from './departmentTransfer.ts';
import { lockAdminAvailability } from '../users/adminGuard.ts';
import { parseSourceStatus, type ImportRow } from '../../db/employee-import.ts';
import { writeAdminAudit } from '../../audit.ts';

export const EMPLOYEE_ACTION_ROLES = Object.fromEntries(
  ['master_data', 'list', 'create', 'update', 'set_active', 'reset_password'].map((action) => [action, ['HR', 'SUPER_ADMIN'] as const]),
);
const profile = z.object({
  employeeName: text.max(200), employeeType: text.toUpperCase().pipe(z.enum(['EMPLOYEE', 'VISITOR'])),
  email: text.max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/),
  phone: text.max(30).refine((v) => normalizeIndonesianPhone(v) !== null, 'Nomor WhatsApp tidak valid.')
    .transform((v) => normalizeIndonesianPhone(v)!), department: text.max(200),
  section: optionalText, jobTitle: text.max(200), joinDate: date, pointOfHire: optionalText,
  // Kept on record only; the first password is the employee ID (owner decision 2026-12-07, replaces Q3b).
  birthDate: date.nullish(),
});
const schedule = z.object({rosterCode:z.enum(['4:2','5:2','6:2','8:2','10:2']),siteLocationId:z.uuid(),plannedD1:date});
export function createEmployeeManagementRoutes(db: Database, origin: string) {
  const app = protectedRoutes(db, origin, ['HR', 'SUPER_ADMIN']);
  app.post('/', async (c) => {
    const actor = c.get('actor');
    await requireChangedPassword(db, actor);
    const { action, body } = actionBody(await jsonBody(z.record(z.string(), z.unknown()), c.req), EMPLOYEE_ACTION_ROLES, actor);
    const response = await db.begin(async (tx) => {
      const args: Record<string, unknown> = { p_actor_user_id: actor.id };
      if (action === 'master_data') return { masterData: await rpc(tx, 'get_employee_management_master_data', args) };
      if (action === 'list') {
        const listed = await rpc(tx, 'list_employee_management_records', {
          ...args, p_search: parse(optionalText, body.search), p_include_inactive: parse(z.boolean().default(true), body.includeInactive),
          p_limit: parse(z.number().int().min(1).max(1000).default(1000), body.limit), p_offset: parse(z.number().int().min(0).max(1_000_000).default(0), body.offset),
        }) as { items?: { employee_id: string }[] } & Record<string, unknown>;
        // The legacy routine predates birth dates; add them for the edit form.
        const ids = (listed.items ?? []).map((record) => record.employee_id);
        const dates = new Map(ids.length ? (await tx<{ id: string; birth_date: string | null }[]>`
          select id,birth_date::text from public.employees where id in ${tx(ids)}`).map((row) => [row.id, row.birth_date]) : []);
        const accounts=await relatedRoleAccounts(tx,ids);
        const sources = new Map(ids.length ? (await tx<{ employee_id: string; after_data: { source: ImportRow['source']; sourceAsOfDate?: string } }[]>`
          select distinct on (employee_id) employee_id,after_data from public.employee_management_audit
          where employee_id in ${tx(ids)} and operation_key like 'EMPLOYEE_SOURCE:%' and jsonb_typeof(after_data->'source')='object'
          order by employee_id,
            case when after_data->>'sourceAsOfDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then after_data->>'sourceAsOfDate' end desc nulls last,
            created_at desc,operation_key desc`).map(row => [row.employee_id, {
            ...row.after_data.source, asOfDate: row.after_data.sourceAsOfDate ?? null,
            statusInfo: parseSourceStatus(String(row.after_data.source.status ?? '')),
          }]) : []);
        return { ...listed, items: (listed.items ?? []).map((record) => ({ ...record, birth_date: dates.get(record.employee_id) ?? null,
          sourceInfo: sources.get(record.employee_id) ?? null,
          role_accounts:accounts.filter(account=>account.owner_id===record.employee_id).map(account=>({id:account.id,username:account.username,
            role:account.role,department:account.department,isActive:account.is_active})) })) };
      }
      args.p_operation_key = parse(text.max(200).default(`EMPLOYEE_MANAGEMENT:${action}:${crypto.randomUUID()}`), body.operationKey);
      // Serialize retries before the legacy routines inspect their audit records.
      await tx`select pg_advisory_xact_lock(hashtextextended(${String(args.p_operation_key)},0))`;
      if (action==='update') {
        const [previous]=await tx`select employee_id,actor_user_id,after_data from public.employee_management_audit
          where operation_key=${String(args.p_operation_key)} and action='UPDATE'`;
        if (previous) {
          if (previous.employee_id!==body.employeeId || previous.actor_user_id!==actor.id)
            throw new HTTPException(409,{message:'Operation key sudah digunakan untuk perubahan lain.'});
          return {result:previous.after_data};
        }
        await lockAdminAvailability(tx);
      }
      let birthDate: string | null | undefined;
      if (action === 'create' || action === 'update') {
        const p = parse(profile, body);
        birthDate = p.birthDate;
        Object.assign(args, { p_employee_name: p.employeeName, p_employee_type: p.employeeType, p_email: p.email,
          p_phone: p.phone, p_department: p.department, p_section: p.section, p_job_title: p.jobTitle,
          p_join_date: p.joinDate, p_point_of_hire: p.pointOfHire, p_roster_code:null,
          p_site_location_id:null, p_planned_d1:null });
        if (action==='create' || ['rosterCode','siteLocationId','plannedD1'].some(key=>Object.hasOwn(body,key))) {
          const planning=parse(schedule,body);
          Object.assign(args,{p_roster_code:planning.rosterCode,p_site_location_id:planning.siteLocationId,p_planned_d1:planning.plannedD1});
        }
      }
      if (action === 'create') args.p_employee_code = parse(text.regex(/^\d{7}$/), body.employeeCode);
      else args.p_employee_id = parse(z.uuid(), body.employeeId);
      const transfer=action==='update' ? await prepareDepartmentTransfer(tx,String(args.p_employee_id),String(args.p_department),body.roleDecisions) : null;
      const previousBirthDate=action==='update' && birthDate!==undefined
        ? (await tx<{birth_date:string|null}[]>`select birth_date::text from public.employees where id=${String(args.p_employee_id)}`)[0]!.birth_date
        : null;
      if (action === 'set_active') args.p_is_active = parse(z.boolean(), body.isActive);
      if (action === 'set_active' || action === 'reset_password') args.p_remarks = parse(text.max(1000), body.remarks);
      // The first and every reset password is the employee ID; the user must change it at login (7-day expiry).
      let temporaryPassword: string | null = null;
      if (action === 'create') temporaryPassword = String(args.p_employee_code);
      if (action === 'reset_password') {
        const [employee] = await tx<{ employee_code: string }[]>`select employee_code from public.employees where id=${String(args.p_employee_id)}`;
        if (!employee) throw new HTTPException(404, { message: 'Employee tidak ditemukan.' });
        temporaryPassword = employee.employee_code;
      }
      if (temporaryPassword) args.p_password_hash = await hash(temporaryPassword);
      const names: Record<string, string> = { create: 'create_employee_onboarding', update: 'update_employee_management',
        set_active: 'set_employee_management_active', reset_password: 'reset_employee_temporary_password' };
      const result = await rpc(tx, names[action]!, args) as Record<string, unknown>;
      if (transfer) {
        await applyDepartmentTransfer(tx,actor,transfer,String(args.p_operation_key));
      }
      if (temporaryPassword && result.idempotent === true)
        throw new HTTPException(409, { message: 'Permintaan sudah diproses. Jalankan reset baru untuk password sementara baru.' });
      const employeeId = action === 'create' ? (result.employee as { id?: string } | undefined)?.id : String(args.p_employee_id ?? '');
      if (birthDate!==undefined && birthDate!==previousBirthDate && employeeId && (action === 'create' || action === 'update')) {
        await tx`update public.employees set birth_date=${birthDate} where id=${employeeId}`;
        await writeAdminAudit(tx,actor,'EMPLOYEE',employeeId,action==='create'?'CREATE':'UPDATE',
          action==='create'?null:{birth_date:previousBirthDate}, {birth_date:birthDate,operationKey:String(args.p_operation_key)});
      }
      const user = result.user as { username: string } | undefined;
      return { result, ...(temporaryPassword ? { credentials: { username: user?.username ?? result.username,
        temporaryPassword, shownOnce: true, mustChangePassword: true } } : {}) };
    });
    return c.json({ success: true, action, requestId: crypto.randomUUID(), ...response });
  });
  return app;
}
