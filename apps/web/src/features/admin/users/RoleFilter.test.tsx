// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAuthStore, useTRFStore } from '@/store';
import type { User, UserRole } from '@/types';
import SuperAdminPage from '@/features/super-admin/SuperAdminPage';
import UsersPage from './UsersPage';

const user = (username: string, role: UserRole, is_active = true): User => ({
  id: username, username, email: `${username}@example.invalid`, role, department: 'Operations', is_active,
});
const users = [user('ani', 'EMPLOYEE'), user('budi', 'EMPLOYEE'), user('citra', 'EMPLOYEE', false), user('ani.hod', 'HOD'), user('root', 'SUPER_ADMIN')];

let container: HTMLDivElement, root: Root;
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  useAuthStore.setState({ currentUser: users[4]! });
  useTRFStore.setState({ users, employees: [], trfs: [], fetchUsers: vi.fn().mockResolvedValue(undefined) });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const show = (page: ReactElement) => act(async () => root.render(<MemoryRouter>{page}</MemoryRouter>));
const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Filter role"] button')];
const labels = () => buttons().map((button) => button.textContent);
const pick = (name: string) => act(async () => buttons().find((button) => button.textContent!.startsWith(name))!.click());
const rows = () => [...container.querySelectorAll('tbody tr')].map((row) => row.querySelector('td')!.textContent);

it.each([['Super Admin', <SuperAdminPage />], ['Kelola User', <UsersPage />]] as const)('%s lists the accounts of the chosen role', async (_name, page) => {
  await show(page);
  expect(labels()).toEqual(['Semua5', 'EMPLOYEE3', 'ADMIN_DEPT0', 'HOD1', 'HR0', 'PM0', 'GA0', 'SUPER_ADMIN1']);
  expect(rows()).toHaveLength(5);
  await pick('HOD');
  expect(rows()).toEqual(['ani.hod']);
  expect(buttons().filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.textContent)).toEqual(['HOD1']);
  await pick('GA');
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toMatch(/Tidak ada user|No users found/);
  await pick('Semua');
  expect(rows()).toHaveLength(5);
});

it('combines the role with the search and keeps the counts in step', async () => {
  await show(<UsersPage />);
  const search = container.querySelector<HTMLInputElement>('input[type="text"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'ani');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(labels()).toEqual(['Semua2', 'EMPLOYEE1', 'ADMIN_DEPT0', 'HOD1', 'HR0', 'PM0', 'GA0', 'SUPER_ADMIN0']);
  await pick('EMPLOYEE');
  expect(rows()).toEqual(['ani']);
});
