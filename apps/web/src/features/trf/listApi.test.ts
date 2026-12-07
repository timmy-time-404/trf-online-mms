import { beforeEach, expect, it, vi } from 'vitest';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/api/client', () => ({ apiRequest: request }));

import { allMatchingTRFs } from './listApi';
import type { TRF } from '@/types';

const row = (id: string) => ({ id } as TRF);
beforeEach(() => request.mockReset());

it('exports every server page with the same role, range and filters', async () => {
  request.mockResolvedValueOnce({ items: Array.from({ length: 50 }, (_, i) => row(String(i))), total: 51, page: 1, pageSize: 50 });
  request.mockResolvedValueOnce({ items: [row('50')], total: 51, page: 2, pageSize: 50 });
  expect(await allMatchingTRFs({ range: 'all', status: 'SUBMITTED', search: 'Alice' })).toHaveLength(51);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/trfs?page=1&from=all&status=SUBMITTED&search=Alice',
    '/trfs?page=2&from=all&status=SUBMITTED&search=Alice',
  ]);
});

it('rejects a shifted or incomplete export instead of silently omitting rows', async () => {
  request.mockResolvedValueOnce({ items: Array.from({ length: 50 }, (_, i) => row(String(i))), total: 51, page: 1, pageSize: 50 });
  request.mockResolvedValueOnce({ items: [row('0')], total: 51, page: 2, pageSize: 50 });
  await expect(allMatchingTRFs({})).rejects.toThrow('Data TRF berubah');
});
