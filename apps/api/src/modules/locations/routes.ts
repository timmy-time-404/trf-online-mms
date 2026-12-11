import { z } from 'zod';
import { protectedRoutes, parse, jsonBody, type Database } from '../../http.ts';
import { requireRole } from '../../middleware/auth.ts';
import { writeAdminAudit } from '../../audit.ts';
import { search, searchArrangement } from './repository.ts';

const list = (max: number) => z.string().max(500).default('')
  .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean).slice(0, max));
const query = z.object({
  keyword: z.string().max(200).default(''),
  type: z.string().min(1).max(100).optional(),
  types: list(10),
  provinces: list(20),
}).refine((q) => q.type || q.types.length, { message: 'Tipe lokasi wajib diisi.' });

export function createLocationsRoutes(db: Database, origin: string) {
  const app = protectedRoutes(db, origin);
  app.post('/', requireRole('HR', 'SUPER_ADMIN'), async (c) => {
    const input = await jsonBody(z.object({
      name:z.string().trim().min(1,'Nama SITE wajib diisi.').max(200),
      code:z.string().trim().min(1,'Kode SITE wajib diisi.').max(50).toUpperCase().regex(/^[A-Z0-9_-]+$/,'Kode SITE hanya boleh huruf, angka, garis bawah atau tanda hubung.'),
    }).strict(), c.req);
    const site = await db.begin(async (tx) => {
      const [row] = await tx`insert into public.locations(name,code,type) values (${input.name},${input.code},'SITE')
        returning id,name,code,type,is_active`;
      await writeAdminAudit(tx,c.get('actor'),'LOCATION',String(row!.id),'CREATE',null,row);
      return row;
    });
    return c.json(site,201);
  });
  app.get('/', async (c) => {
    const input = parse(query, c.req.query());
    return c.json(input.types.length
      ? await searchArrangement(db, input.keyword.trim(), input.types, input.provinces)
      : await search(db, input.keyword, input.type!));
  });
  return app;
}
