import writeXlsxFile from 'write-excel-file/browser';
import { businessDate } from '@trf/shared';
import type { TRF, UserRole } from '@/types';
import { buildTRFWorkbook } from './trfWorkbook';

export async function exportAllTRFsToExcel(
  trfs: TRF[],
  role?: UserRole | string,
): Promise<void> {
  if (trfs.length === 0) return;
  const today = businessDate();
  const roleLabel = role ? `_${String(role).toUpperCase()}` : '';
  await writeXlsxFile(buildTRFWorkbook(trfs)).toFile(`TRF_Export${roleLabel}_${today}.xlsx`);
}
