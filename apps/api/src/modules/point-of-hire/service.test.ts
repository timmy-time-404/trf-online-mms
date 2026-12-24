import { describe, expect, it } from 'vitest';
import { aggregatePointOfHire } from './service.ts';

describe('Point of Hire aggregate', () => {
  it('keeps every active group in the total and merges city aliases', () => {
    const result = aggregatePointOfHire([
      { point_of_hire: 'Solo', count: 2 }, { point_of_hire: 'Surakarta', count: 1 },
      { point_of_hire: 'Bahadopi', count: 3 }, { point_of_hire: 'Bahodopi', count: 1 },
      { point_of_hire: 'Brisbane, Australia', count: 2 }, { point_of_hire: 'Unknown', count: 1 },
      { point_of_hire: null, count: 4 },
    ], ['Human Resources']);
    expect(result.total).toBe(14);
    expect(result.provinces.find((item) => item.name === 'Jawa Tengah')?.cities).toContainEqual({ name: 'Surakarta', count: 3 });
    expect(result.provinces.find((item) => item.name === 'Sulawesi Tengah')?.cities).toContainEqual({ name: 'Bahodopi', count: 4 });
    expect(result.abroad).toEqual([{ name: 'Brisbane, Australia', count: 2 }]);
    expect(result.unmapped).toEqual([{ value: 'Unknown', count: 1 }]);
    expect(result.missing).toBe(4);
    expect(result.provinces.reduce((sum, item) => sum + item.count, 0) + result.abroad.reduce((sum, item) => sum + item.count, 0)
      + result.unmapped.reduce((sum, item) => sum + item.count, 0) + result.missing).toBe(result.total);
  });
});
