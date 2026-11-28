import { describe, expect, it } from 'vitest';
import { leadTime, workingMs } from './leadTime.ts';

// WITA = UTC+8. 2026-11-23 is a Monday.
const wita = (local: string) => new Date(`${local}+08:00`).toISOString();
const days = (ms: number) => ms / 86_400_000;

describe('workingMs', () => {
  it('counts Monday to Friday in WITA and skips the weekend', () => {
    expect(days(workingMs(new Date(wita('2026-11-23T08:00:00')), new Date(wita('2026-11-24T08:00:00'))))).toBe(1);
    // Friday 12:00 → Monday 12:00 is half of Friday plus half of Monday.
    expect(days(workingMs(new Date(wita('2026-11-27T12:00:00')), new Date(wita('2026-11-30T12:00:00'))))).toBe(1);
    // Saturday to Sunday: nothing.
    expect(workingMs(new Date(wita('2026-11-28T00:00:00')), new Date(wita('2026-11-30T00:00:00')))).toBe(0);
  });
});

describe('leadTime', () => {
  const at = (status: string, local: string) => ({ status, at: wita(local) });

  it('splits a finished TRF into stages and leaves out time back with the employee', () => {
    const result = leadTime(wita('2026-11-23T08:00:00'), [
      at('SUBMITTED', '2026-11-23T08:00:00'),
      at('PENDING_APPROVAL', '2026-11-23T20:00:00'),   // Admin Dept 0.5 day
      at('NEEDS_REVISION', '2026-11-24T08:00:00'),     // HOD 0.5 day
      at('SUBMITTED', '2026-11-25T08:00:00'),          // revision 1 day, not counted
      at('PENDING_APPROVAL', '2026-11-25T08:00:00'),
      at('HOD_APPROVED', '2026-11-25T20:00:00'),       // HOD +0.5
      at('HR_APPROVED', '2026-11-26T08:00:00'),        // HR 0.5
      at('PM_APPROVED', '2026-11-26T20:00:00'),        // PM 0.5
      at('GA_PROCESSED', '2026-11-30T20:00:00'),       // GA: Thu 20:00 → Mon 20:00 = 4h + Fri + 20h = 2 days
    ]);
    expect(result.outcome).toBe('DONE');
    expect(result.stages).toMatchObject({ ADMIN_DEPT: 0.5, HOD: 1, HR: 0.5, PM: 0.5, GA: 2, REVISION: 1 });
    expect(result.totalDays).toBe(4.5);
    expect(result.overTarget).toBe(true);
    expect(result.closedAt).toBe(wita('2026-11-30T20:00:00'));
  });

  it('counts an open TRF up to now and draft time from creation (Q1: from creation)', () => {
    const result = leadTime(wita('2026-11-23T08:00:00'), [
      at('DRAFT', '2026-11-23T08:00:00'),
      at('SUBMITTED', '2026-11-24T08:00:00'),
    ], new Date(wita('2026-11-24T20:00:00')));
    expect(result).toMatchObject({ outcome: 'OPEN', totalDays: 1.5, closedAt: null, overTarget: false });
    expect(result.stages).toMatchObject({ DRAFT: 1, ADMIN_DEPT: 0.5 });
  });

  it('never marks a rejected or cancelled TRF as over target', () => {
    const result = leadTime(wita('2026-11-02T08:00:00'), [
      at('SUBMITTED', '2026-11-02T08:00:00'), at('REJECTED', '2026-11-20T08:00:00'),
    ]);
    expect(result).toMatchObject({ outcome: 'REJECTED', overTarget: false });
    expect(result.totalDays).toBeGreaterThan(4);
  });
});
