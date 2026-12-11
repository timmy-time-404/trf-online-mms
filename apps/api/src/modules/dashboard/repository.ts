import { normalizeDepartment } from '@trf/shared';
import type { Actor } from '../../middleware/auth.ts';
import type { Database } from '../../http.ts';
export interface DashboardRow extends Record<string, unknown> {
  id: string; status: string; start_date: string; end_date: string;
  travel_arrangements: { travelType?: string; travelDate?: string }[] | null;
}
/** Rows the stats use: only GA_PROCESSED TRFs count (see dashboardStats). */
export const processedRows = (db: Database, actor: Actor) => visibleRows(db, actor, db`status='GA_PROCESSED'`);
/** A booked trip is not physical presence. Count unique active employees with actual Site In and no actual Site Out. */
export async function actualPresence(db:Database,actor:Actor,today:string) {
  const scope=actor.role==='EMPLOYEE' ? db`e.id=${actor.employeeId}`
    : actor.role==='ADMIN_DEPT' || actor.role==='HOD'
      ? db`${!!normalizeDepartment(actor.department)} and public.normalize_department(e.department)=${normalizeDepartment(actor.department)}` : db`true`;
  const [row]=await db<{on_site_active:number;days_in_site:number}[]>`select count(*)::int as on_site_active,
    coalesce(sum(${today}::date-present.actual_site_in),0)::int as days_in_site from (
      select distinct on (e.id) e.id,c.actual_site_in from public.employees e
      join public.employee_site_cycles c on c.employee_id=e.id
      where e.is_active=true and ${scope} and c.status in ('ON_SITE','TRAVEL_OUT_PENDING')
        and c.actual_site_in is not null and c.actual_site_in<=${today}::date and c.actual_site_out is null
      order by e.id,c.actual_site_in desc,c.cycle_number desc
    ) present`;
  return {onSiteActive:row?.on_site_active??0,daysInSite:row?.days_in_site??0};
}
/** Rows with at least one travel date inside the 7-day week starting at `weekStart`. */
export const weekRows = (db: Database, actor: Actor, weekStart: string) => visibleRows(db, actor, db`exists (
  select 1 from jsonb_array_elements(case when jsonb_typeof(travel_arrangements)='array' then travel_arrangements else '[]'::jsonb end) a
  where a->>'travelDate' >= ${weekStart} and a->>'travelDate' < to_char(${weekStart}::date + 7,'YYYY-MM-DD'))`);
export function visibleRows(db: Database, actor: Actor, filter = db`true`) {
  // D6: dashboard and TRF list use the same department key.
  const scope = actor.role === 'EMPLOYEE' ? db`employee_id=${actor.employeeId}`
    : actor.role === 'ADMIN_DEPT' || actor.role === 'HOD'
      ? db`${!!normalizeDepartment(actor.department)} and public.normalize_department(department)=${normalizeDepartment(actor.department)}` : db`true`;
  return db<DashboardRow[]>`select id,status,start_date::text,end_date::text,travel_arrangements from public.trfs where ${scope} and ${filter}`;
}
