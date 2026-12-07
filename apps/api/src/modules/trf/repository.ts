import type postgres from 'postgres';
import { normalizeDepartment, isUrgent, businessDate, type CreateTRF } from '@trf/shared';
import type { Actor } from '../../middleware/auth.ts';
export type Connection = postgres.Sql | postgres.TransactionSql;
export interface TrfRow extends postgres.Row {
  id: string; employee_id: string; department: string | null; status: string; version: number;
  travel_purpose: string; start_date: string; end_date: string; purpose_remarks: string | null;
}

const visibility = (sql: Connection, actor: Actor) => {
  if (actor.role === 'EMPLOYEE') return sql`t.employee_id=${actor.employeeId}`;
  if (actor.role === 'ADMIN_DEPT' || actor.role === 'HOD') {
    const department = normalizeDepartment(actor.department);
    return sql`${department}<>'' and public.normalize_department(t.department)=${department}`;
  }
  return sql`true`;
};
/**
 * `createdFrom` (WITA date) hides finished TRFs created before it. TRFs still in progress
 * are always returned, whatever their age: the verify, approval and process queues and the
 * menu badges are computed from this list.
 */
/**
 * Why the TRF was last sent back (status_history of the step that chose NEEDS_REVISION).
 * Only meaningful while the TRF is NEEDS_REVISION; the employee needs it to know what to fix.
 */
const revisionNote = (sql: Connection) => sql`(select h.remarks from public.status_history h
  where h.trf_id=t.id and h.new_status='NEEDS_REVISION' order by h.changed_at desc,h.id desc limit 1) as revision_note`;
export const listRows = (sql: Connection, actor: Actor, status?: string, createdFrom?: string) => sql<TrfRow[]>`
  select t.*,t.start_date::text,t.end_date::text,to_jsonb(e) as employee,${revisionNote(sql)}
  from public.trfs t left join public.employees e on e.id=t.employee_id
  where ${visibility(sql, actor)} ${status ? sql`and t.status=${status}` : sql``}
  ${createdFrom ? sql`and (t.created_at >= (${createdFrom}::date)::timestamp at time zone 'Asia/Makassar'
    or t.status not in ('GA_PROCESSED','REJECTED','CANCELLED'))` : sql``}
  order by t.created_at desc,t.id`;
const listFilter = (sql: Connection, actor: Actor, status?: string, createdFrom?: string, search?: string) => sql`
  ${visibility(sql, actor)} ${status ? sql`and t.status=${status}` : sql``}
  ${createdFrom ? sql`and (t.created_at >= (${createdFrom}::date)::timestamp at time zone 'Asia/Makassar'
    or t.status not in ('GA_PROCESSED','REJECTED','CANCELLED'))` : sql``}
  ${search ? sql`and (t.trf_number ilike ${'%' + search + '%'} or t.travel_purpose ilike ${'%' + search + '%'}
    or t.department ilike ${'%' + search + '%'} or e.employee_name ilike ${'%' + search + '%'}
    or e.employee_code ilike ${'%' + search + '%'})` : sql``}`;
export const pageRows = (sql: Connection, actor: Actor, page: number, size: number,
  status?: string, createdFrom?: string, search?: string) => sql<TrfRow[]>`
  select t.*,t.start_date::text,t.end_date::text,to_jsonb(e) as employee,${revisionNote(sql)}
  from public.trfs t left join public.employees e on e.id=t.employee_id
  where ${listFilter(sql,actor,status,createdFrom,search)}
  order by t.created_at desc,t.id desc limit ${size} offset ${(page-1)*size}`;
export const pageCount = async (sql: Connection, actor: Actor, status?: string, createdFrom?: string, search?: string) => {
  const [row] = await sql`select count(*)::int as total from public.trfs t
    left join public.employees e on e.id=t.employee_id where ${listFilter(sql,actor,status,createdFrom,search)}`;
  return Number(row?.total ?? 0);
};
export const statusCounts = async (sql: Connection, actor: Actor, createdFrom?: string) => sql<{status:string;total:number}[]>`
  select t.status,count(*)::int as total from public.trfs t
  where ${visibility(sql,actor)}
  ${createdFrom ? sql`and (t.created_at >= (${createdFrom}::date)::timestamp at time zone 'Asia/Makassar'
    or t.status not in ('GA_PROCESSED','REJECTED','CANCELLED'))` : sql``}
  group by t.status`;
export const findRow = async (sql: Connection, id: string, lock = false) => {
  const [row] = await sql<TrfRow[]>`select t.*,t.start_date::text,t.end_date::text,to_jsonb(e) as employee,${revisionNote(sql)}
    from public.trfs t left join public.employees e on e.id=t.employee_id where t.id=${id}
    ${lock ? sql`for update of t` : sql``}`;
  return row;
};
export const findCancellation = async (sql: Connection, id: string) => {
  const [row] = await sql<{ reason: string | null; actor_name: string | null; cancelled_at: Date }[]>`
    select h.remarks as reason, h.changed_by_name as actor_name, h.changed_at as cancelled_at
    from public.status_history h
    where h.trf_id=${id} and h.new_status='CANCELLED'
    order by h.changed_at desc,h.id desc limit 1`;
  return row ? {
    reason: row.reason ?? undefined,
    actorName: row.actor_name ?? undefined,
    cancelledAt: row.cancelled_at,
  } : undefined;
};
export const findByIdempotencyKey = async (sql: Connection, employeeId: string, key: string) => {
  const [row] = await sql<{ id: string }[]>`select id from public.trfs where employee_id=${employeeId} and idempotency_key=${key}`;
  return row;
};
export const findEmployee = async (sql: Connection, id: string) => {
  const [row] = await sql`select * from public.employees where id=${id} for update`;
  return row;
};
export const employeeScope = (sql: Connection, actor: Actor) => actor.role==='EMPLOYEE' ? sql`id=${actor.employeeId}`
  : ['ADMIN_DEPT','HOD'].includes(actor.role) ? sql`${normalizeDepartment(actor.department)}<>'' and public.normalize_department(department)=${normalizeDepartment(actor.department)}` : sql`true`;
export const formEmployees = (sql: Connection, actor: Actor) => sql`
  select * from public.employees where is_active=true and ${employeeScope(sql,actor)} order by employee_name`;
export const fields = (sql: Connection, input: Partial<CreateTRF>) => ({
  travel_purpose: input.travelPurpose ?? '', start_date: input.startDate || null, end_date: input.endDate || null,
  late_submission_reason: input.lateSubmissionReason?.trim() || null,
  purpose_remarks: input.purposeRemarks ?? null,
  purpose_entries: sql.json(input.purposeEntries ?? []),
  accommodation: input.accommodation ? sql.json(input.accommodation) : null,
  accommodations: sql.json(input.accommodations ?? []), travel_arrangements: sql.json(input.travelArrangements ?? []),
});
export const insertRow = async (sql: Connection, input: Partial<CreateTRF>, department: string, draft = false,
  idempotencyKey: string | null = null) => {
  const [row] = await sql<TrfRow[]>`insert into public.trfs ${sql({ ...fields(sql, input),
    employee_id: input.employeeId!, department, idempotency_key: idempotencyKey, status: draft ? 'DRAFT' : 'SUBMITTED', submitted_at: draft ? null : new Date() })} returning *`;
  return row!;
};
export const changeRow = async (sql: Connection, row: TrfRow, input: Partial<CreateTRF>, resubmit: boolean) => {
  const payload = { ...fields(sql, input), updated_at: new Date(),
    ...(resubmit ? { status: 'SUBMITTED', submitted_at: new Date(), urgency_reference_date: null } : {}) };
  const [changed] = await sql<TrfRow[]>`update public.trfs set ${sql(payload)}
    where id=${row.id} and version=${row.version} and status=${row.status} and employee_id=${row.employee_id} returning *`;
  return changed;
};
export const removeRow = (sql: Connection, row: TrfRow) => sql`delete from public.trfs
  where id=${row.id} and version=${row.version} and status='DRAFT' returning id`;
export const writeHistory = (sql: Connection, actor: Actor, id: string, oldStatus: string | null, newStatus: string, remarks: string) =>
  sql`insert into public.status_history(trf_id,changed_by,changed_by_name,old_status,new_status,remarks)
    values (${id},${actor.id},${actor.displayName},${oldStatus},${newStatus},${remarks})`;

export function employeeDTO(row: postgres.Row) {
  return { id: row.id, userId: row.user_id ?? undefined, employeeCode: row.employee_code,
    employeeName: row.employee_name, employeeType: row.employee_type ?? 'EMPLOYEE',
    department: row.department, jobTitle: row.job_title ?? '-', section: row.section ?? '-',
    email: row.email ?? '', phone: row.phone ?? '', pointOfHire: row.point_of_hire ?? '-',
    dateOfHire: row.join_date, employeeLevel: row.employee_level ?? undefined };
}
export function trfDTO(row: TrfRow) {
  const urgencyReferenceDate = row.urgency_reference_date ? businessDate(new Date(row.urgency_reference_date))
    : row.submitted_at ? businessDate(new Date(row.submitted_at)) : businessDate();
  return { id: row.id, trfNumber: row.trf_number, employeeId: row.employee_id,
    version: row.version, etag: `"${row.version}"`, lateSubmissionReason: row.late_submission_reason ?? undefined,
    urgent: isUrgent(row.purpose_entries?.[0]?.startDate ?? row.start_date,urgencyReferenceDate), urgencyReferenceDate,
    employee: row.employee ? employeeDTO(row.employee) : undefined, department: row.department,
    travelPurpose: row.travel_purpose, startDate: row.start_date ?? '', endDate: row.end_date ?? '',
    purposeRemarks: row.purpose_remarks ?? undefined, status: row.status,
    revisionNote: row.status === 'NEEDS_REVISION' ? row.revision_note ?? undefined : undefined,
    purposeEntries: row.purpose_entries ?? [], accommodations: row.accommodations ?? [],
    accommodation: row.accommodation ?? undefined, travelArrangements: row.travel_arrangements ?? [],
    adminDeptVerify: row.admin_dept_verify ?? undefined, parallelApproval: row.parallel_approval ?? undefined,
    pmApproval: row.pm_approval ?? undefined, gaProcess: row.ga_process ?? undefined,
    gaDocuments: row.ga_documents ?? {}, lumpsumAmount: row.lumpsum_amount == null ? undefined : Number(row.lumpsum_amount),
    lumpsumCurrency: row.lumpsum_currency ?? undefined, lumpsumNote: row.lumpsum_note ?? undefined,
    lumpsumInputBy: row.lumpsum_input_by ?? undefined, lumpsumInputAt: row.lumpsum_input_at ?? undefined,
    submittedAt: row.submitted_at ?? undefined, createdAt: row.created_at, updatedAt: row.updated_at };
}
