// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { TRF } from '@/types';
const { toFile, save } = vi.hoisted(() => ({ toFile:vi.fn(), save:vi.fn() }));
vi.mock('write-excel-file/browser', () => ({ default: () => ({ toFile }) }));
vi.mock('html2canvas', () => ({ default:async () => ({ width:100,height:100,toDataURL:() => 'data:image/jpeg;base64,test' }) }));
vi.mock('jspdf', () => ({ default:class {
  internal = { pageSize:{getWidth:() => 210,getHeight:() => 297} };
  getImageProperties() { return {width:100,height:100}; }
  addImage() {}
  save = save;
} }));
import { exportTRFToExcel } from './exportTRFToExcel';
import { exportAllTRFsToExcel } from './exportAllTRFsToExcel';
import { exportTRFToPDF } from './exportTRFToPDF';
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });
it.each([
  ['2026-12-10T15:59:00Z','2026-12-10'],
  ['2026-12-10T16:30:00Z','2026-12-11'],
])('uses WITA dates in every export filename at %s', async (instant, date) => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(instant));
  const trf = { trfNumber:'TRF-WITA',travelArrangements:[] } as unknown as TRF;
  await exportTRFToExcel(trf);
  expect(toFile).toHaveBeenLastCalledWith(`TRF_TRF-WITA_${date}.xlsx`);
  await exportAllTRFsToExcel([trf], 'HR');
  expect(toFile).toHaveBeenLastCalledWith(`TRF_Export_HR_${date}.xlsx`);
  const pending = exportTRFToPDF(trf);
  await vi.advanceTimersByTimeAsync(500); await pending;
  expect(save).toHaveBeenCalledWith(`TRF_TRF-WITA_${date}.pdf`);
});
