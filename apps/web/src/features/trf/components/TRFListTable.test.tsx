// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { TRF } from '@/types';

vi.mock('@/store', () => ({ useAuthStore: (select: (state: { currentUser: null }) => unknown) => select({ currentUser: null }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/lib/trfPermissions', () => ({ canEditTRF: () => false, canDeleteDraft: () => false }));
vi.mock('@/components/common/StatusBadge', () => ({ default: () => null }));
vi.mock('@/features/trf/components/TRFNotice', () => ({ default: () => null }));

import TRFListTable from './TRFListTable';

it('shows distinct Employee IDs for TRFs owned by employees with the same name', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const trfs = ['8920001', '8920002'].map((code, index) => ({
    id: `trf-${index}`, trfNumber: `TRF-${index}`, status: 'SUBMITTED', travelPurpose: 'TRAINING',
    employee: { employeeName: 'Budi Contoh', employeeCode: code, department: 'Survey' },
  })) as unknown as TRF[];
  try {
    await act(async () => root.render(<TRFListTable trfs={trfs} showActions={false} />));
    const rows = container.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Budi Contoh');
    expect(rows[0]?.textContent).toContain('8920001');
    expect(rows[1]?.textContent).toContain('Budi Contoh');
    expect(rows[1]?.textContent).toContain('8920002');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
