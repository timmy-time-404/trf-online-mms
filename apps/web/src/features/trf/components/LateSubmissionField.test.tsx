// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import LateSubmissionField from './LateSubmissionField';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('does not turn an on-time submitted trip urgent during approver editing', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.setSystemTime(new Date('2026-12-02T04:00:00Z'));
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LateSubmissionField start="2026-12-07" value="" onChange={() => {}} submissionDate="2026-11-17" />));
    expect(host.querySelector('textarea')).toBeNull();
    await act(async () => root.render(<LateSubmissionField start="2026-12-07" value="" onChange={() => {}} />));
    expect(host.querySelector('textarea')?.required).toBe(true);
    await act(async () => root.render(<LateSubmissionField start="2026-12-07" value="Historical reason" onChange={() => {}} submissionDate="2026-11-17" />));
    expect(host.textContent).not.toContain('Urgent');
    expect(host.querySelector('textarea')?.required).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});
