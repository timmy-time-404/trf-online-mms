import { expect, it } from 'vitest';
import { addMonths } from './routes.ts';

it('moves a date by whole months and clamps to the last day of the month', () => {
  expect(addMonths('2026-11-28', -12)).toBe('2025-11-28');
  expect(addMonths('2024-02-29', -12)).toBe('2023-02-28');
  expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  expect(addMonths('2026-01-15', -12)).toBe('2025-01-15');
});
