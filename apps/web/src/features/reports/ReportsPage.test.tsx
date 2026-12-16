// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/api/client', () => ({ apiRequest: request }));
vi.mock('react-router-dom', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
import ReportsPage from './ReportsPage';

let container: HTMLDivElement;
let root: Root;
const deferred = () => {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
const item = { id:'trf-b', trfNumber:'TRF-B', employeeName:'Dummy EMPLOYEE', employeeCode:'8920001', department:'HRMD',
  status:'GA_PROCESSED', createdAt:'2026-12-02T00:00:00Z', outcome:'DONE',
  stages:{DRAFT:0,ADMIN_DEPT:1,HOD:1,HR:1,PM:1,GA:1,REVISION:0},
  totalDays:5,closedAt:'2026-12-02T00:00:00Z',overTarget:false };
const changeFrom = async (value: string) => {
  const field = container.querySelector<HTMLInputElement>('#lead-from')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles:true }));
    field.dispatchEvent(new Event('change', { bubbles:true }));
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it.each(['success', 'error'])('keeps the latest filter when an older %s settles last', async (oldResult) => {
  const old = deferred(), latest = deferred();
  request.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
  await act(async () => root.render(<ReportsPage />));
  await changeFrom('2025-01-01');
  await act(async () => latest.resolve({ items:[item] }));
  expect(container.textContent).toContain('TRF-B');
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  await act(async () => oldResult === 'success' ? old.resolve({ items:[] }) : old.reject(new Error('Old request failed')));
  expect(container.textContent).toContain('TRF-B');
  expect(container.querySelector<HTMLInputElement>('#lead-from')?.value).toBe('2025-01-01');
  expect(container.querySelector<HTMLButtonElement>('button')?.disabled).toBe(false);
});
