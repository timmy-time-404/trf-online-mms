import { normalizeDepartment } from '@trf/shared';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { parse, protectedRoutes, type Database } from '../../http.ts';
import { requireChangedPassword } from '../operations.ts';
import { aggregatePointOfHire, type HireCountRow } from './service.ts';

export function createPointOfHireRoutes(db: Database, origin: string) {
  const app = protectedRoutes(db, origin, ['HOD', 'HR', 'PM', 'GA', 'SUPER_ADMIN']);
  app.get('/', async (c) => {
    const actor = c.get('actor');
    await requireChangedPassword(db, actor);
    const requested = parse(z.string().trim().max(200).optional(), c.req.query('department'));
    const ownDepartment = normalizeDepartment(actor.department);
    if (actor.role === 'HOD' && !ownDepartment) throw new HTTPException(403, { message: 'Department akun belum ditentukan.' });
    const filter = actor.role === 'HOD' ? ownDepartment : normalizeDepartment(requested);
    const scope = filter ? db`and public.normalize_department(department)=${filter}` : db``;
    const [rows, departmentRows] = await Promise.all([
      db<HireCountRow[]>`select point_of_hire, count(*)::int as count from public.employees
        where is_active=true and is_demo=false ${scope} group by point_of_hire`,
      db<{ department: string }[]>`select distinct trim(department) as department from public.employees
        where is_active=true and is_demo=false and nullif(trim(department),'') is not null
        ${actor.role === 'HOD' ? db`and public.normalize_department(department)=${ownDepartment}` : db``}
        order by department`,
    ]);
    return c.json(aggregatePointOfHire(rows, departmentRows.map((row) => row.department)));
  });
  return app;
}
