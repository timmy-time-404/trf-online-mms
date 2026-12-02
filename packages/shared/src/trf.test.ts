import { describe, expect, it } from 'vitest';
import { businessDate } from './business';
import { createTRFSchema, createTRFSchemaForDate, systemRecallEditSchema, systemRecallEditSchemaForDate, validateTravelPurposeEntries } from './trf';

// D8: near-date fixtures require an explicit late submission reason.
const input = { lateSubmissionReason: 'Test fixture', employeeId: '00000000-0000-4000-8000-000000000001', travelPurpose: 'TRAINING',
  startDate: '2026-12-01', endDate: '2026-12-02', purposeRemarks: 'Training', travelArrangements: [] };
describe('TRF input', () => {
  it('accepts legacy fields and rejects status injection', () => {
    expect(createTRFSchema.safeParse(input).success).toBe(true);
    expect(createTRFSchema.safeParse({ ...input, status: 'PM_APPROVED' }).success).toBe(false);
  });
  it('validates all modern entries and mirrors the first in legacy columns', () => {
    const first = { id: 'entry-1', travelPurpose: 'BUSINESS_TRIP', startDate: '2026-12-04',
      endDate: '2026-12-05', purposeRemarks: 'Meeting' };
    expect(createTRFSchema.parse({ ...input, purposeEntries: [first] })).toMatchObject(firstWithoutId(first));
    expect(createTRFSchema.safeParse({ ...input, purposeEntries: [first, { ...first, id: 'entry-2', purposeRemarks: ' ' }] }).success).toBe(false);
  });
  it('keeps internal recall purpose out of employee creation but validates a verified system edit', () => {
    const entry = { id: 'recall', travelPurpose: 'EARLY_RECALL', startDate: '2026-12-04',
      endDate: '2026-12-04', purposeRemarks: 'Return to site' };
    const recall = { ...input, purposeEntries: [entry], travelPurpose: entry.travelPurpose };
    expect(createTRFSchema.safeParse(recall).success).toBe(false);
    expect(systemRecallEditSchema.safeParse(recall).success).toBe(true);
    expect(validateTravelPurposeEntries([entry])).toBeTruthy();
    expect(validateTravelPurposeEntries([entry], true)).toBeNull();
    const timelyRecall = { ...recall, lateSubmissionReason: undefined };
    expect(systemRecallEditSchemaForDate('2026-11-14').safeParse(timelyRecall).success).toBe(true);
    expect(systemRecallEditSchemaForDate('2026-12-02').safeParse(timelyRecall).success).toBe(false);
    expect(createTRFSchemaForDate('2026-11-14').safeParse(timelyRecall).success).toBe(false);
  });
  it('uses the original submission date for an unchanged trip and keeps H-14 inclusive', () => {
    const timely = { ...input, startDate:'2026-12-07', endDate:'2026-12-08', lateSubmissionReason:undefined };
    expect(createTRFSchemaForDate('2026-11-17').safeParse(timely).success).toBe(true);
    expect(createTRFSchemaForDate('2026-12-02').safeParse(timely).success).toBe(false);
    expect(createTRFSchemaForDate('2026-11-23').safeParse(timely).success).toBe(true);
    expect(createTRFSchemaForDate('2026-11-24').safeParse(timely).success).toBe(false);
    expect(businessDate(new Date('2026-12-02T15:59:59Z'))).toBe('2026-12-02');
    expect(businessDate(new Date('2026-12-02T16:00:00Z'))).toBe('2026-12-03');
  });
});
function firstWithoutId(entry: { travelPurpose: string; startDate: string; endDate: string; purposeRemarks: string }) {
  return { travelPurpose: entry.travelPurpose, startDate: entry.startDate, endDate: entry.endDate, purposeRemarks: entry.purposeRemarks };
}
