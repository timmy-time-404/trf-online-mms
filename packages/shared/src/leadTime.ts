// Q1: lead time of a TRF, from creation to GA_PROCESSED, in WITA working days (Mon–Fri).
const DAY_MS = 86_400_000;
const WITA_OFFSET_MS = 8 * 3_600_000; // Asia/Makassar, no daylight saving

/**
 * Milliseconds between two instants that fall on a WITA Monday–Friday.
 * ponytail: public holidays count as working days; add a holiday list when HR provides one.
 */
export function workingMs(start: Date, end: Date) {
  let total = 0;
  for (let t = start.getTime(); t < end.getTime();) {
    const localDayStart = Math.floor((t + WITA_OFFSET_MS) / DAY_MS) * DAY_MS;
    const segmentEnd = Math.min(end.getTime(), localDayStart + DAY_MS - WITA_OFFSET_MS);
    const weekday = new Date(localDayStart).getUTCDay();
    if (weekday !== 0 && weekday !== 6) total += segmentEnd - t;
    t = segmentEnd;
  }
  return total;
}

export const LEAD_TIME_TARGET_DAYS = 4;
export const LEAD_TIME_STAGES = ['DRAFT', 'ADMIN_DEPT', 'HOD', 'HR', 'PM', 'GA', 'REVISION'] as const;
export type LeadTimeStage = (typeof LEAD_TIME_STAGES)[number];

/** Who the TRF waits for while it has this status. */
const STAGE_OF_STATUS: Record<string, LeadTimeStage> = {
  DRAFT: 'DRAFT', SUBMITTED: 'ADMIN_DEPT', PENDING_APPROVAL: 'HOD', ADMIN_DEPT_VERIFIED: 'HOD',
  HOD_APPROVED: 'HR', HR_APPROVED: 'PM', PM_APPROVED: 'GA', NEEDS_REVISION: 'REVISION', REVISED: 'ADMIN_DEPT',
};
const CLOSING = { GA_PROCESSED: 'DONE', REJECTED: 'REJECTED', CANCELLED: 'CANCELLED' } as const;

export interface LeadTimeResult {
  outcome: 'DONE' | 'OPEN' | 'REJECTED' | 'CANCELLED';
  /** Working days per stage, one decimal. */
  stages: Record<LeadTimeStage, number>;
  /** Creation to GA_PROCESSED (or to now while open), without the time back with the employee for revision. */
  totalDays: number;
  closedAt: string | null;
  overTarget: boolean;
}

const round = (ms: number) => Math.round((ms / DAY_MS) * 10) / 10;

/** `history`: every status the TRF entered, with when (status_history.new_status / changed_at). */
export function leadTime(createdAt: string, history: { status: string; at: string }[], now = new Date()): LeadTimeResult {
  const events = [...history].sort((a, b) => a.at.localeCompare(b.at));
  const ms = Object.fromEntries(LEAD_TIME_STAGES.map((stage) => [stage, 0])) as Record<LeadTimeStage, number>;
  let outcome: LeadTimeResult['outcome'] = 'OPEN';
  let closedAt: string | null = null;
  let cursor = new Date(createdAt);
  let stage: LeadTimeStage = STAGE_OF_STATUS[events[0]?.status ?? 'SUBMITTED'] ?? 'ADMIN_DEPT';
  for (const event of events) {
    const at = new Date(event.at);
    if (at > cursor) { ms[stage] += workingMs(cursor, at); cursor = at; }
    const closing = CLOSING[event.status as keyof typeof CLOSING];
    if (closing) { outcome = closing; closedAt = event.at; break; }
    stage = STAGE_OF_STATUS[event.status] ?? stage;
  }
  if (outcome === 'OPEN' && now > cursor) ms[stage] += workingMs(cursor, now);
  const stages = Object.fromEntries(LEAD_TIME_STAGES.map((s) => [s, round(ms[s])])) as Record<LeadTimeStage, number>;
  const totalDays = round(LEAD_TIME_STAGES.reduce((sum, s) => (s === 'REVISION' ? sum : sum + ms[s]), 0));
  return { outcome, stages, totalDays, closedAt, overTarget: outcome !== 'REJECTED' && outcome !== 'CANCELLED' && totalDays > LEAD_TIME_TARGET_DAYS };
}
