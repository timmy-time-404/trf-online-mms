// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/api/client', () => ({ apiRequest: request }));
vi.mock('@/lib/employeeManagementApi', () => ({ getEmployeeManagementMasterData: async () => ({ masterData: { departments: ['HRMD'] } }) }));
vi.mock('react-router-dom', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
import SettingsPage from './SettingsPage';

const overview = {
  temporaryPassword: { days: 7, updatedAt: '2026-12-22T00:00:00Z', waiting: 193, expired: 3, nextExpiry: '2026-12-22T22:12:00Z' },
  roles: [{ role: 'HR', real: 0, demo: 1 }, { role: 'HOD', real: 1, demo: 1 }],
  demo: { phone: '****0000', department: 'HRMD', accounts: [{ id: 'demo-hr', username: 'demo.hr', role: 'HR', isActive: true, mustChangePassword: false }] },
};
const failed = { id: 'message-1', status: 'FAILED', attempts: 5, note: 'Fonnte rejected attachment: url unreachable', phone: '****7890',
  createdAt: '2026-12-20T00:00:00Z', sentAt: null, trfId: 'trf-1', trfNumber: 'TRF-20261220-0001' };
let container: HTMLDivElement;
let root: Root;
const button = (name: string, scope: ParentNode = document) => [...scope.querySelectorAll('button')].find((item) => item.textContent === name)!;
const click = async (target: HTMLElement) => { await act(async () => { target.click(); }); };
const calls = (method: string) => request.mock.calls.filter(([, options]) => options?.method === method).map(([path]) => path);

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  request.mockImplementation(async (path: string, options?: { method?: string }) => path === '/settings/whatsapp' ? [failed]
    : options?.method === 'DELETE' ? { deleted: 0, deactivated: 1 } : overview);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => { root.render(<SettingsPage />); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); vi.unstubAllGlobals(); });

it('shows when passwords expire in WITA and which roles lack a real account', () => {
  expect(container.textContent).toContain('193 akun belum mengganti password awal');
  expect(container.textContent).toContain('23 Des 2026');
  expect(container.textContent).toMatch(/06[.:]12 WITA/);
  expect(container.textContent).toContain('Belum ada');
  expect(container.textContent).toContain('url unreachable');
});

it('asks before deleting demo accounts and names the roles left without an approver', async () => {
  await click(button('Hapus akun demo'));
  expect(calls('DELETE')).toEqual([]);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('HR belum punya akun resmi');
  await click(button('Batal', dialog));
  expect(calls('DELETE')).toEqual([]);
  await click(button('Hapus akun demo'));
  await click(button('Hapus akun demo', document.querySelector('[role="dialog"]')!));
  expect(calls('DELETE')).toEqual(['/settings/demo-accounts']);
});

it('resends a message only after confirmation', async () => {
  await click(button('Kirim ulang'));
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('****7890');
  expect(calls('POST')).toEqual([]);
  await click(button('Kirim ulang', document.querySelector('[role="dialog"]')!));
  expect(calls('POST')).toEqual(['/settings/whatsapp/message-1/resend']);
});
