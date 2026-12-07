// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAuthStore, useTRFStore } from '@/store';
import EarlyRecallFormPage from './EarlyRecallFormPage';

const { detail } = vi.hoisted(() => ({ detail: vi.fn() }));
vi.mock('@/lib/earlyRecallApi', () => ({ getEarlyRecallDetail: detail }));

const employee = { id: 'employee-1', employeeCode: 'TEST', employeeName: 'Test Employee',
  employeeType: 'EMPLOYEE' as const, department: 'HRMD', jobTitle: 'Engineer', section: 'Ops',
  email: '', phone: '', pointOfHire: '' };
const labels = ['Approved Leave Start', 'Approved Leave End', 'Proposed Return Date'];
let container: HTMLDivElement, root: Root;
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  detail.mockReset();
  useAuthStore.setState({ currentUser: { id: 'hod-1', username: 'hod', email: 'hod@example.invalid', role: 'HOD', department: 'HRMD' } });
  useTRFStore.setState({ employees: [employee] });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

async function mount(element: React.ReactNode) { await act(async () => root.render(element)); }
function inputsFor(name: string) {
  const matching = [...container.querySelectorAll('label')].filter((label) => label.textContent?.includes(name));
  return matching.map((label) => {
    const input = document.getElementById(label.htmlFor) as HTMLInputElement | null;
    expect(input).not.toBeNull(); expect(input?.type).toBe('date');
    expect(input?.required).toBe(true); expect(input?.labels).toHaveLength(1);
    let clicks = 0;
    input?.addEventListener('click', () => { clicks++; }, { once: true });
    label.click(); expect(clicks).toBe(1);
    return input!;
  });
}
function checkLabels() { for (const name of labels) expect(inputsFor(name)).toHaveLength(1); }

it('associates each required date with its label on the new form', async () => {
  await mount(<MemoryRouter><EarlyRecallFormPage /></MemoryRouter>);
  checkLabels();
});

it('retains labels on an editable recall', async () => {
  detail.mockResolvedValue({ item: { id: 'recall-1', status: 'NEEDS_REVISION', employee_id: employee.id,
    employee: { employee_code: employee.employeeCode, employee_name: employee.employeeName, department: employee.department },
    approved_leave_start: '2027-01-01', approved_leave_end: '2027-01-20', proposed_return_date: '2027-01-10', reason: 'Work' } });
  await mount(<MemoryRouter initialEntries={['/early-recall/recall-1/edit']}><Routes>
    <Route path="/early-recall/:id/edit" element={<EarlyRecallFormPage />} />
  </Routes></MemoryRouter>);
  checkLabels();
});

it('uses unique date input IDs across form instances', async () => {
  await mount(<MemoryRouter><EarlyRecallFormPage /><EarlyRecallFormPage /></MemoryRouter>);
  for (const name of labels) {
    const inputs = inputsFor(name);
    expect(inputs).toHaveLength(2);
    expect(new Set(inputs.map((input) => input.id)).size).toBe(2);
  }
});
