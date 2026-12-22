import { expect, it } from 'vitest';
import { isHRLumpsumAmount } from './lumpsumOptions.ts';
it('accepts zero but rejects unlisted amounts', () => {
  expect(isHRLumpsumAmount(0)).toBe(true);
  expect(isHRLumpsumAmount(1)).toBe(false);
});
