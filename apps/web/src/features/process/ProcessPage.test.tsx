// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { request, process, processing } = vi.hoisted(() => ({
  request: vi.fn(), process: vi.fn(), processing: vi.fn(),
}));
vi.mock('@/api/client', () => ({ apiRequest: request }));
vi.mock('@/store/gaProcess', () => ({ gaProcessTRF: process }));
vi.mock('@/store', () => ({
  useAuthStore: () => ({ currentUser: { id: 'ga-1', username: 'ga', role: 'GA' } }),
  useTRFStore: () => ({ getTRFsForProcessing: processing, forceRefreshTRFs: vi.fn(), fetchTRFs: vi.fn(),
    trfPage: 1, trfTotal: 1, trfLoading: false, trfError: null }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ProcessPage from './ProcessPage';

const base = {
  id: 'trf-1', trfNumber: 'TRF-1', employeeId: 'employee-1', version: 3,
  status: 'PM_APPROVED', travelPurpose: 'TRAINING', startDate: '2026-12-20',
  endDate: '2026-12-22', travelArrangements: [],
};
const ticket = { name: 'ticket.pdf', url: '/api/trf-documents/trf-1/flightTicket' };
let container: HTMLDivElement;
let root: Root;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  processing.mockReturnValue([base]);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<ProcessPage />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it('reloads documents and version on reopening after upload and can complete processing', async () => {
  request.mockResolvedValueOnce(base).mockResolvedValueOnce({ ...base, version: 4, gaDocuments: { flightTicket: ticket } })
    .mockResolvedValueOnce({ ...base, version: 4, gaDocuments: { flightTicket: ticket } })
    .mockResolvedValueOnce({ ...base, version: 5, gaDocuments: { flightTicket: { ...ticket, name: 'replacement.pdf' } } });
  process.mockResolvedValue(true);

  await act(async () => button(container, 'Process').click());
  const fileInput = dialog()!.querySelectorAll<HTMLInputElement>('input[type="file"]')[1]!;
  const file = new File(['%PDF-1.4'], 'ticket.pdf', { type: 'application/pdf' });
  await act(async () => {
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => button(dialog()!, 'Cancel').click());
  await act(async () => button(container, 'Process').click());

  expect(dialog()?.textContent).toContain('ticket.pdf');
  const replacementInput = dialog()!.querySelectorAll<HTMLInputElement>('input[type="file"]')[1]!;
  await act(async () => {
    Object.defineProperty(replacementInput, 'files', { configurable: true, value: [new File(['%PDF-1.4'], 'replacement.pdf', { type: 'application/pdf' })] });
    replacementInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(dialog()?.textContent).toContain('replacement.pdf');
  await act(async () => button(dialog()!, 'Complete Processing').click());
  expect(process).toHaveBeenCalledWith('trf-1', 'ga-1', 'ga', { transportation: '' }, '', 5);
  expect(request).toHaveBeenCalledWith('/trf-documents/trf-1/flightTicket', expect.objectContaining({ method: 'POST', version: 4 }));
  expect(request).toHaveBeenCalledWith('/trfs/trf-1');
});
