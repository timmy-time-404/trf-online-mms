import { HIRE_PROVINCES, provinceOfHire } from '@trf/shared';

export interface HireCountRow { point_of_hire: string | null; count: number }

export function aggregatePointOfHire(rows: HireCountRow[], departments: string[]) {
  const provinces = HIRE_PROVINCES.map(({ code, name, regionCode }) => ({ code, name, regionCode, count: 0, cities: [] as { name: string; count: number }[] }));
  const provinceByCode = new Map(provinces.map((province) => [province.code, province]));
  const abroad = new Map<string, number>();
  const unmapped = new Map<string, number>();
  let total = 0;
  let missing = 0;
  for (const row of rows) {
    const count = Number(row.count);
    total += count;
    const result = provinceOfHire(row.point_of_hire);
    if (result.kind === 'missing') missing += count;
    else if (result.kind === 'abroad') abroad.set(result.name, (abroad.get(result.name) ?? 0) + count);
    else if (result.kind === 'unmapped') unmapped.set(result.value, (unmapped.get(result.value) ?? 0) + count);
    else {
      const province = provinceByCode.get(result.province.code)!;
      province.count += count;
      const city = province.cities.find((entry) => entry.name === result.city);
      if (city) city.count += count;
      else province.cities.push({ name: result.city, count });
    }
  }
  for (const province of provinces) province.cities.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'id'));
  return {
    total, departments, provinces,
    abroad: [...abroad].map(([name, count]) => ({ name, count })),
    unmapped: [...unmapped].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count),
    missing,
  };
}
