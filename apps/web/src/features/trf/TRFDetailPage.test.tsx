// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toast } from 'sonner';

const { deleteTRF, getTRFById, navigate, fetchAllData, route } = vi.hoisted(() => ({
  deleteTRF: vi.fn(), getTRFById: vi.fn(), navigate: vi.fn(), fetchAllData: vi.fn(), route:{id:'draft-1'},
}));
vi.mock('@/api/client', async (original) => ({ ...await original<typeof import('@/api/client')>(), apiRequest: vi.fn().mockResolvedValue({ id: 'draft-1', trfNumber: 'TRF-1', status: 'DRAFT' }) }));
vi.mock('@/store', () => ({ useTRFStore: () => ({ deleteTRF, getTRFById, fetchAllData }), useAuthStore: () => ({currentUser:{employeeId:'employee'}}) }));
vi.mock('react-router-dom', () => ({ useParams: () => route, useNavigate: () => navigate }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./components/TRFDetailView', () => ({ default: ({ onDelete }: { onDelete: () => void }) => <button onClick={onDelete}>Delete</button> }));
vi.mock('./components/ExportTRFButton', () => ({ default: () => null }));
vi.mock('@/components/common/ConfirmDialog', () => ({
  default: ({ open, loading, onConfirm }: { open: boolean; loading: boolean; onConfirm: () => void }) =>
    open ? <button disabled={loading} onClick={onConfirm}>Confirm delete</button> : null,
}));
import TRFDetailPage from './TRFDetailPage';
import { apiRequest } from '@/api/client';
import { ApiError } from '@/api/client';

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.clearAllMocks();
  route.id = 'draft-1';
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  getTRFById.mockReturnValue({ id: 'draft-1', trfNumber: 'TRF-1', status: 'DRAFT' });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<TRFDetailPage />));
  await act(async () => container.querySelector('button')!.click());
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it('keeps the user on the detail page and reports a failed deletion', async () => {
  deleteTRF.mockResolvedValue(false);
  await act(async () => container.querySelectorAll('button')[1].click());
  expect(toast.error).toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  expect(container.querySelectorAll('button')[1].disabled).toBe(false);
});

it('waits for confirmation from the database before showing success or navigating', async () => {
  let finish!: (success: boolean) => void;
  deleteTRF.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
  await act(async () => container.querySelectorAll('button')[1].click());
  expect(container.querySelectorAll('button')[1].disabled).toBe(true);
  expect(toast.success).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  await act(async () => finish(true));
  expect(toast.success).toHaveBeenCalledOnce();
  expect(navigate).toHaveBeenCalledWith('/trf');
});

it('does not show actions for the previous record while the new route is loading', async () => {
  getTRFById.mockReturnValue(undefined);
  vi.mocked(apiRequest).mockImplementationOnce(() => new Promise(() => {}));
  route.id = 'draft-2';
  await act(async () => root.render(<TRFDetailPage />));
  expect(container.textContent).toContain('Memuat TRF...');
  expect(container.textContent).not.toContain('Delete');
});

it('distinguishes a server failure from a missing record and lets the user retry', async () => {
  route.id = 'unavailable-trf';
  vi.mocked(apiRequest).mockRejectedValueOnce(new ApiError(503, 'Server unavailable'));
  await act(async () => root.render(<TRFDetailPage />));
  expect(container.textContent).not.toContain('TRF tidak ditemukan');
  expect(container.textContent).toContain('TRF gagal dimuat');
  const retry = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Coba lagi');
  expect(retry).toBeDefined();
  vi.mocked(apiRequest).mockResolvedValueOnce({ id: route.id, trfNumber: 'TRF-RETRY', status: 'DRAFT' });
  await act(async () => retry!.click());
  expect(container.textContent).toContain('Delete');
  expect(container.textContent).not.toContain('TRF gagal dimuat');
});

it('shows an explicit zero allowance instead of hiding the HR decision', async () => {
  route.id = 'zero-lumpsum';
  vi.mocked(apiRequest).mockResolvedValueOnce({ id: route.id, trfNumber: 'TRF-1', status: 'HR_APPROVED', lumpsumAmount: 0 });
  await act(async () => root.render(<TRFDetailPage />));
  expect(container.textContent).toContain('Rp0 (tanpa lumpsum)');
});
