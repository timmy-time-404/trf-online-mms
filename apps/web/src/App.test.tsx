// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { state, data } = vi.hoisted(() => ({
  state: { currentUser: { role: 'EMPLOYEE', mustChangePassword: true, phoneVerificationRequired: true },
    isAuthenticated: true, isLoading: false, loadUserFromSession: vi.fn(), invalidateSession: vi.fn() },
  data: { fetchEmployees: vi.fn(), fetchTRFs: vi.fn(), fetchReferenceMaster: vi.fn() },
}));
vi.mock('@/store', () => ({ useAuthStore: (select: (value: typeof state) => unknown) => select(state),
  useTRFStore: (select: (value: typeof data) => unknown) => select(data) }));
vi.mock('react-router-dom', async (original) => ({ ...await original<typeof import('react-router-dom')>(),
  Navigate: ({ to }: { to: string }) => <p data-redirect={to}>Redirect</p> }));
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }));
vi.mock('@/features/auth/VerifyPhonePage', () => ({ default: () => <h1>Verify phone</h1> }));
vi.mock('@/features/auth/ChangePasswordPage', () => ({ default: () => <h1>Change password</h1> }));
import App from './App';

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  state.currentUser = { role: 'EMPLOYEE', mustChangePassword: true, phoneVerificationRequired: true };
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

it.each(['/verify-phone', '/change-password'])('keeps first login at the phone step when opening %s', async (pathname) => {
  window.history.replaceState(null, '', pathname);
  await act(async () => { root.render(<App />); await vi.dynamicImportSettled(); });
  if (pathname === '/verify-phone') expect(container.textContent).toContain('Verify phone');
  else expect(container.querySelector('[data-redirect]')?.getAttribute('data-redirect')).toBe('/verify-phone');
});

it('allows password replacement only after phone confirmation', async () => {
  state.currentUser.phoneVerificationRequired = false;
  window.history.replaceState(null, '', '/change-password');
  await act(async () => { root.render(<App />); await vi.dynamicImportSettled(); });
  expect(container.textContent).toContain('Change password');
});
