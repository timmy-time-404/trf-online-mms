import { businessDate, businessWeekStart } from '@trf/shared';
import { z } from 'zod';
import { protectedRoutes, parse, type Database } from '../../http.ts';
import { processedRows, weekRows, actualPresence } from './repository.ts';
import { dashboardStats, weeklyTravel } from './service.ts';
export function createDashboardRoutes(db: Database, origin: string) {
  const app = protectedRoutes(db, origin);
  app.get('/stats', async (c) => {
    const [rows,presence]=await Promise.all([processedRows(db,c.get('actor')),actualPresence(db,c.get('actor'),businessDate())]);
    return c.json(dashboardStats(rows,presence));
  });
  app.get('/weekly', async (c) => {
    const weekStart = parse(z.iso.date(), c.req.query('weekStart') ?? businessWeekStart());
    return c.json(weeklyTravel(await weekRows(db, c.get('actor'), weekStart), weekStart));
  });
  return app;
}
