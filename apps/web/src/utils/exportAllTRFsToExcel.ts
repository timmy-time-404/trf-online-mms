import writeXlsxFile from 'write-excel-file/browser';
import type { TRF, UserRole } from '@/types';
import { buildTRFWorkbook } from './trfWorkbook';

export async function exportAllTRFsToExcel(
  trfs: TRF[],
  role?: UserRole | string,
): Promise<void> {
  if (trfs.length === 0) return;
  const today = new Date().toISOString().slice(0, 10);
  const roleLabel = role ? `_${String(role).toUpperCase()}` : '';
  await writeXlsxFile(buildTRFWorkbook(trfs)).toFile(`TRF_Export${roleLabel}_${today}.xlsx`);
}
