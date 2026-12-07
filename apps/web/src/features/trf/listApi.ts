import { apiRequest } from '@/api/client';
import type { TRF, TRFStatus } from '@/types';

export interface TRFPage { items: TRF[]; total: number; page: number; pageSize: number }
export interface TRFListQuery { range?: 'recent' | 'all'; status?: TRFStatus; search?: string; page?: number }

export function trfListUrl(query: TRFListQuery) {
  const params = new URLSearchParams({ page: String(query.page ?? 1) });
  if (query.range === 'all') params.set('from','all');
  if (query.status) params.set('status',query.status);
  if (query.search?.trim()) params.set('search',query.search.trim());
  return '/trfs?' + params;
}

export async function allMatchingTRFs(query: TRFListQuery): Promise<TRF[]> {
  const items: TRF[] = [];
  const ids = new Set<string>();
  let expectedTotal: number | undefined;
  for (let page=1; page<=100000; page++) {
    const result = await apiRequest<TRFPage>(trfListUrl({ ...query, page }));
    if (expectedTotal === undefined) expectedTotal = result.total;
    if (result.total !== expectedTotal || result.page !== page || result.pageSize !== 50 || result.items.length > 50)
      throw new Error('Ekspor TRF tidak lengkap. Muat ulang dan coba lagi.');
    for (const item of result.items) {
      if (ids.has(item.id)) throw new Error('Data TRF berubah selama ekspor. Muat ulang dan coba lagi.');
      ids.add(item.id);
      items.push(item);
    }
    if (items.length === expectedTotal) return items;
    if (result.items.length === 0 || items.length > expectedTotal)
      throw new Error('Ekspor TRF tidak lengkap. Muat ulang dan coba lagi.');
  }
  throw new Error('Ekspor TRF melebihi batas halaman.');
}
