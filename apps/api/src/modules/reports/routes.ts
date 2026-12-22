import { addDays, businessDate, leadTime } from '@trf/shared';
import { z } from 'zod';
import { protectedRoutes, parse, type Database } from '../../http.ts';

interface Row { id: string; trf_number: string; department: string | null; status: string;
  created_at: Date; employee_name: string | null; employee_code: string | null; history: { status: string; at: string }[] }

/** Q1/Q2: lead time per TRF created in [from, to] (WITA dates), for HR, PM and SUPER_ADMIN. */
export function createReportRoutes(db: Database, origin: string) {
  const app = protectedRoutes(db, origin, ['HR', 'PM', 'SUPER_ADMIN']);
  app.get('/lead-time', async (c) => {
    const to = parse(z.iso.date(), c.req.query('to') ?? businessDate());
    const from = parse(z.iso.date(), c.req.query('from') ?? addDays(to, -89));
    if (from > to) return c.json({ message: 'Tanggal awal harus sebelum tanggal akhir.' }, 400);
    const rows = await db<Row[]>`
      select t.id,t.trf_number,t.department,t.status,t.created_at,e.employee_name,e.employee_code,
        coalesce(json_agg(json_build_object('status',h.new_status,'at',h.changed_at) order by h.changed_at,h.id)
          filter (where h.id is not null),'[]') as history
      from public.trfs t
      left join public.employees e on e.id=t.employee_id
      left join public.status_history h on h.trf_id=t.id
      where t.created_at >= (${from}::date)::timestamp at time zone 'Asia/Makassar'
        and t.created_at < (${to}::date + 1)::timestamp at time zone 'Asia/Makassar'
      group by t.id,e.employee_name,e.employee_code
      order by t.created_at desc,t.id`;
    const now = new Date();
    return c.json({ from, to, items: rows.map((row) => ({
      id: row.id, trfNumber: row.trf_number, employeeName: row.employee_name ?? '-', employeeCode: row.employee_code ?? '-',
      department: row.department ?? '-', status: row.status, createdAt: row.created_at,
      ...leadTime(new Date(row.created_at).toISOString(), row.history, now),
    })) });
  });
  return app;
}
