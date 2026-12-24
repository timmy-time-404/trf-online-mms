// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import PointOfHireDashboard from './PointOfHireDashboard';

const getPointOfHire = vi.hoisted(() => vi.fn());
vi.mock('@/lib/pointOfHireApi', () => ({ getPointOfHire }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const container = document.createElement('div');
document.body.append(container);
const root = createRoot(container);
const response = {
  total: 5, departments: ['HRMD', 'Survey'],
  provinces: [
    { code: 'ID-JI', regionCode: '35', name: 'Jawa Timur', count: 3, cities: [{ name: 'Surabaya', count: 3 }] },
    { code: 'ID-SU', regionCode: '12', name: 'Sumatera Utara', count: 2, cities: [{ name: 'Medan', count: 2 }] },
  ], abroad: [], unmapped: [], missing: 0,
};
afterEach(async () => { await act(async () => root.render(null)); vi.clearAllMocks(); });

it('links keyboard map selection with city details and department filtering', async () => {
  getPointOfHire.mockResolvedValue(response);
  await act(async () => root.render(<PointOfHireDashboard role="HR" />));
  expect(container.querySelectorAll('svg[aria-label="Peta Point of Hire Indonesia, 38 provinsi"] path')).toHaveLength(38);
  const java = container.querySelector('path[aria-label="Jawa Timur, 3 karyawan"]') as SVGPathElement;
  expect(java.getAttribute('tabindex')).toBe('0');
  await act(async () => java.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  expect(container.querySelector('[role="tooltip"]')?.textContent).toContain('Surabaya 3');
  await act(async () => java.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(container.textContent).toContain('Kota asal · Jawa Timur');
  expect(container.textContent).toContain('Surabaya');
  await act(async () => java.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(container.textContent).not.toContain('Kota asal · Jawa Timur');
  const select = container.querySelector('select')!;
  await act(async () => { select.value = 'Survey'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(getPointOfHire).toHaveBeenLastCalledWith('Survey');
});
