// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { request, process, processing, errorToast } = vi.hoisted(() => ({
  request: vi.fn(), process: vi.fn(), processing: vi.fn(), errorToast: vi.fn(),
}));
vi.mock('@/api/client', () => ({ apiRequest: request, ApiError: class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
} }));
vi.mock('@/store/gaProcess', () => ({ gaProcessTRF: process }));
vi.mock('@/store', () => ({
  useAuthStore: () => ({ currentUser: { id: 'ga-1', username: 'ga', role: 'GA' } }),
  useTRFStore: () => ({ getTRFsForProcessing: processing, forceRefreshTRFs: vi.fn() }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: errorToast } }));

import ProcessPage from './ProcessPage';
import { ApiError } from '@/api/client';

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

it('confirms deletion, clears the slot, and requires a remaining document before processing', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  request.mockResolvedValueOnce({ ...base, gaDocuments: { flightTicket: ticket } })
    .mockResolvedValueOnce({ ...base, version: 4, gaDocuments: {} });
  await act(async () => button(container, 'Process').click());
  await act(async () => button(dialog()!, 'Hapus').click());
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('ticket.pdf'));
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => button(dialog()!, 'Hapus').click());
  expect(request).toHaveBeenCalledWith('/trf-documents/trf-1/flightTicket', { method: 'DELETE', version: 3 });
  expect(dialog()?.textContent).not.toContain('ticket.pdf');
  await act(async () => button(dialog()!, 'Complete Processing').click());
  expect(process).not.toHaveBeenCalled();
  expect(errorToast).toHaveBeenCalledWith(expect.stringContaining('minimal 1 dokumen'));
  confirm.mockRestore();
});

it.each([409, 412])('shows a readable conflict for document deletion (%i)', async (status) => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  request.mockResolvedValueOnce({ ...base, gaDocuments: { flightTicket: ticket } })
    .mockRejectedValueOnce(new ApiError(status, 'conflict'));
  await act(async () => button(container, 'Process').click());
  await act(async () => button(dialog()!, 'Hapus').click());
  expect(errorToast).toHaveBeenCalledWith(expect.stringContaining('muat ulang'));
  expect(dialog()?.textContent).toContain('ticket.pdf');
  confirm.mockRestore();
});
