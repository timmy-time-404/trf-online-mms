import type postgres from 'postgres';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { normalizeDepartment, userRoleSchema } from '@trf/shared';
import { parse, found } from '../../http.ts';
import type { Actor } from '../../middleware/auth.ts';
import { writeAdminAudit } from '../../audit.ts';
import { assertAdminRemains } from '../users/adminGuard.ts';

const roleDecisionSchema = z.object({
  userId:z.uuid(), action:z.enum(['MOVE','KEEP','DEACTIVATE']), remarks:z.string().trim().max(1000).default(''),
  role:userRoleSchema, department:z.string().nullable(), isActive:z.boolean(),
}).strict().refine(value => value.action !== 'KEEP' || value.remarks.length > 0, 'Alasan mempertahankan penugasan role wajib diisi.');
const roleDecisionsSchema = z.array(roleDecisionSchema).max(100).default([]);
export interface RelatedRoleAccount extends postgres.Row {
  id:string; owner_id:string; username:string; role:string; department:string|null; is_active:boolean;
}
export const relatedRoleAccounts = (tx:postgres.TransactionSql, ids:string[], lock=false) => ids.length
  ? tx<RelatedRoleAccount[]>`select u.id,e.id as owner_id,u.username,u.role,u.department,u.is_active
    from public.users u join public.employees e on (u.employee_id=e.id or u.account_employee_id=e.id or u.id=e.user_id)
    where e.id in ${tx(ids)} and u.role<>'EMPLOYEE' order by u.id ${lock ? tx`for update of u` : tx``}`
  : Promise.resolve([] as RelatedRoleAccount[]);

export async function prepareDepartmentTransfer(tx:postgres.TransactionSql, employeeId:string, nextDepartment:string, body:unknown) {
  const [employee] = await tx`select id,department from public.employees where id=${employeeId} for update`;
  found(employee);
  const decisions = parse(roleDecisionsSchema, body);
  if (normalizeDepartment(String(employee!.department)) === normalizeDepartment(nextDepartment)) {
    if (decisions.length) throw new HTTPException(409,{message:'Department atau penugasan sudah berubah. Muat ulang data employee.'});
    return null;
  }
  const accounts = await relatedRoleAccounts(tx,[employeeId],true);
  if (accounts.length !== decisions.length || new Set(decisions.map(item=>item.userId)).size !== accounts.length)
    throw new HTTPException(400,{message:'Pilih keputusan untuk setiap akun role terkait sebelum transfer department.'});
  for (const account of accounts) {
    const decision=decisions.find(item=>item.userId===account.id);
    if (!decision || decision.role!==account.role || decision.department!==account.department || decision.isActive!==account.is_active)
      throw new HTTPException(409,{message:'Penugasan akun role berubah. Muat ulang data dan tinjau keputusan transfer.'});
  }
  return { employeeId,fromDepartment:String(employee!.department),toDepartment:nextDepartment,accounts,decisions };
}

export async function applyDepartmentTransfer(tx:postgres.TransactionSql, actor:Actor,
  plan:NonNullable<Awaited<ReturnType<typeof prepareDepartmentTransfer>>>, operationKey:string) {
  for (const before of plan.accounts) {
    const decision=plan.decisions.find(item=>item.userId===before.id)!;
    await assertAdminRemains(tx,before.id,decision.action==='DEACTIVATE' && before.role==='SUPER_ADMIN' && before.is_active);
    const [after]=await tx`update public.users set
      department=${decision.action==='MOVE' ? plan.toDepartment : before.department},
      is_active=${decision.action==='DEACTIVATE' ? false : before.is_active} where id=${before.id}
      returning id,username,role,department,is_active`;
    await tx`update public.app_sessions set revoked_at=now(),revoke_reason='DEPARTMENT_TRANSFER'
      where user_id=${before.id} and revoked_at is null`;
    await writeAdminAudit(tx,actor,'USER',before.id,decision.action==='DEACTIVATE'?'DEACTIVATE':'UPDATE',before,
      {...after,transfer:{employeeId:plan.employeeId,fromDepartment:plan.fromDepartment,toDepartment:plan.toDepartment,
        decision:decision.action,remarks:decision.remarks,operationKey}});
  }
}
