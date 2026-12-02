// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import TravelPurposeSection from './TravelPurposeSection';

let container: HTMLDivElement;
let root: Root;
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  container?.remove();
});

it('shows the system recall purpose without offering a replacement purpose or period', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<TravelPurposeSection lockedPurpose entries={[{
    id: 'recall', travelPurpose: 'EARLY_RECALL', startDate: '2026-12-04',
    endDate: '2026-12-04', purposeRemarks: 'Return to site',
  }]} onChange={vi.fn()} />));
  expect(container.textContent).toContain('Early Recall (ditetapkan oleh sistem)');
  expect(container.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
  expect(container.textContent).not.toContain('Add Period');
  expect(container.querySelector('textarea')).not.toHaveProperty('disabled', true);
});
