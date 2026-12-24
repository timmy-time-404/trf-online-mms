// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccommodationEntry } from './components/accommodationEntries';
import type { TravelArrangement, TravelPurposeEntry } from '@/types';
import { createEmptyPurposeEntry } from './components/travelPurposeEntries';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(), createTRF: vi.fn(), fetchAllData: vi.fn(), info: vi.fn(), error: vi.fn(), success: vi.fn(),
  user: { id: 'user-a', role: 'EMPLOYEE' },
  employees: [{ id: 'employee-a', userId: 'user-a', department: 'HRMD' }],
  purposes: undefined as undefined | { entries: TravelPurposeEntry[]; onChange: (entries: TravelPurposeEntry[]) => void },
  accommodation: undefined as undefined | { entries: AccommodationEntry[]; onChange: (entries: AccommodationEntry[]) => void },
  travel: undefined as undefined | { arrangements: TravelArrangement[]; onChange: (entries: TravelArrangement[]) => void },
  late: undefined as undefined | { value: string; onChange: (value: string) => void },
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/store', () => ({
  useAuthStore: () => ({ currentUser: mocks.user }),
  useTRFStore: () => ({ createTRF: mocks.createTRF, fetchAllData: mocks.fetchAllData, employees: mocks.employees }),
}));
vi.mock('sonner', () => ({ toast: { info: mocks.info, error: mocks.error, success: mocks.success } }));
vi.mock('./components/TravelPurposeSection', () => ({ default: (props: NonNullable<typeof mocks.purposes>) => { mocks.purposes = props; return null; } }));
vi.mock('./components/AccommodationSection', () => ({ default: (props: NonNullable<typeof mocks.accommodation>) => { mocks.accommodation = props; return null; } }));
vi.mock('./components/TravelArrangementSection', () => ({ default: (props: NonNullable<typeof mocks.travel>) => { mocks.travel = props; return null; } }));
vi.mock('./components/LateSubmissionField', () => ({ default: (props: NonNullable<typeof mocks.late>) => { mocks.late = props; return null; } }));
vi.mock('./components/SearchableEmployeeInfoSection', () => ({ default: () => null }));
import TRFNewPage from './TRFNewPage';

const key = 'trf-new-form:user-a';
const empty = () => ({ purposeEntries: [createEmptyPurposeEntry()], accommodationEntries: [], travelArrangements: [], lateSubmissionReason: '' });
let root: Root | undefined;
let container: HTMLDivElement;
const mount = async () => {
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<React.StrictMode><TRFNewPage /></React.StrictMode>));
};
const unmount = async () => { if (root) await act(async () => root!.unmount()); root = undefined; container?.remove(); };
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); sessionStorage.clear();
  mocks.user = { id: 'user-a', role: 'EMPLOYEE' };
  mocks.createTRF.mockResolvedValue({ id: 'created-trf' }); mocks.fetchAllData.mockResolvedValue(undefined);
});
afterEach(async () => { await unmount(); vi.restoreAllMocks(); });

describe('new TRF session recovery', () => {
  it('shows Attention after Travel Arrangement and before form actions', async () => {
    await mount();
    const attention = container.querySelector('#travel-attention-heading');
    const actions = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Simpan draft');
    expect(attention?.textContent).toBe('Attention');
    expect(attention!.compareDocumentPosition(actions!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('reuses the submission key after a failed request and form recovery', async () => {
    mocks.createTRF.mockResolvedValue(null);
    await mount();
    await act(async () => mocks.late!.onChange('Recover this request'));
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Simpan draft')!.click());
    const firstKey = mocks.createTRF.mock.calls[0][1];
    expect(firstKey).toMatch(/^[0-9a-f-]{36}$/);
    await unmount(); await mount();
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Simpan draft')!.click());
    expect(mocks.createTRF.mock.calls[1][1]).toBe(firstKey);
  });
  it('does not save an untouched form or announce restoration after returning', async () => {
    await mount(); expect(sessionStorage.getItem(key)).toBeNull();
    await unmount(); await mount();
    expect(mocks.info).not.toHaveBeenCalled(); expect(sessionStorage.getItem(key)).toBeNull();
  });
  it('discards empty snapshots left by the previous implementation', async () => {
    sessionStorage.setItem(key, JSON.stringify(empty()));
    await mount(); expect(mocks.info).not.toHaveBeenCalled(); expect(sessionStorage.getItem(key)).toBeNull();
  });
  it.each(['not JSON', '{}'])('ignores malformed recovery data (%s)', async (stored) => {
    sessionStorage.setItem(key, stored);
    await mount(); expect(mocks.info).not.toHaveBeenCalled(); expect(sessionStorage.getItem(key)).toBeNull();
  });
  it.each(['purpose', 'accommodation', 'travel', 'late reason'] as const)('restores meaningful %s input after remount, with one toast', async (kind) => {
    await mount();
    await act(async () => {
      if (kind === 'purpose') mocks.purposes!.onChange([{ ...createEmptyPurposeEntry(), travelPurpose: '["TRAINING"]' }]);
      if (kind === 'accommodation') mocks.accommodation!.onChange([{ _id: 'hotel-row', hotelName: 'Hotel', checkInDate: '', checkOutDate: '' }]);
      if (kind === 'travel') mocks.travel!.onChange([{ travelType: 'TRAVEL_IN', arrangementType: 'BY_SITE_SERVICE', transportation: 'FLIGHT', travelDate: '', fromLocation: 'Makassar', toLocation: '', specialArrangement: false }]);
      if (kind === 'late reason') mocks.late!.onChange('Operational urgency');
    });
    const saved = sessionStorage.getItem(key); expect(saved).not.toBeNull();
    await unmount(); await mount();
    expect(mocks.info).toHaveBeenCalledExactlyOnceWith('Isian TRF sebelumnya dipulihkan.');
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(JSON.parse(saved!));
  });
  it('removes the snapshot when all fields return to empty, ignoring generated row IDs', async () => {
    await mount();
    await act(async () => mocks.late!.onChange('Reason')); expect(sessionStorage.getItem(key)).not.toBeNull();
    await act(async () => {
      mocks.late!.onChange('   ');
      mocks.purposes!.onChange([createEmptyPurposeEntry()]);
      mocks.accommodation!.onChange([{ _id: 'new-id', hotelName: '', checkInDate: '', checkOutDate: '', remarks: ' ' }]);
      mocks.travel!.onChange([{ id: 'new-travel-id', travelType: 'TRAVEL_IN', arrangementType: 'BY_SITE_SERVICE', transportation: 'FLIGHT', travelDate: '', fromLocation: '', toLocation: '', specialArrangement: false }]);
    });
    expect(sessionStorage.getItem(key)).toBeNull();
    await unmount(); await mount(); expect(mocks.info).not.toHaveBeenCalled();
  });
  it('keeps recovery data isolated between user accounts', async () => {
    const data = { ...empty(), lateSubmissionReason: 'Private plan A' };
    sessionStorage.setItem(key, JSON.stringify(data)); mocks.user = { id: 'user-b', role: 'EMPLOYEE' };
    await mount(); expect(mocks.info).not.toHaveBeenCalled(); expect(mocks.late!.value).toBe('');
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(data);
    expect(sessionStorage.getItem('trf-new-form:user-b')).toBeNull();
  });
  it('discards saved input on Cancel', async () => {
    await mount(); await act(async () => mocks.late!.onChange('Reason'));
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
    await act(async () => button.click());
    expect(sessionStorage.getItem(key)).toBeNull(); expect(mocks.navigate).toHaveBeenCalledWith('/trf');
  });
  it.each([true, false])('clears saved input only after a successful draft save (success=%s)', async (success) => {
    mocks.createTRF.mockResolvedValue(success ? { id: 'created-trf' } : null);
    await mount(); await act(async () => mocks.late!.onChange('Reason'));
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Simpan draft')!;
    await act(async () => button.click());
    expect(mocks.createTRF).toHaveBeenCalled();
    if (success) expect(sessionStorage.getItem(key)).toBeNull();
    else expect(sessionStorage.getItem(key)).not.toBeNull();
  });
  it('clears saved input after the user confirms a successful TRF submission', async () => {
    await mount();
    await act(async () => mocks.purposes!.onChange([{ ...createEmptyPurposeEntry(), travelPurpose: '["TRAINING"]',
      startDate: '2030-01-01', endDate: '2030-01-02', purposeRemarks: 'Training' }]));
    expect(sessionStorage.getItem(key)).not.toBeNull();
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Submit TRF')!.click());
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Kirim')!.click());
    expect(mocks.createTRF.mock.calls[0]?.[0]).toMatchObject({ draft: false });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(mocks.navigate).toHaveBeenCalledWith('/trf/created-trf');
  });
  it('continues working when browser storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage blocked'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('Storage blocked'); });
    await mount(); await act(async () => mocks.late!.onChange('Reason'));
    expect(mocks.late!.value).toBe('Reason'); expect(mocks.info).not.toHaveBeenCalled();
  });
});
