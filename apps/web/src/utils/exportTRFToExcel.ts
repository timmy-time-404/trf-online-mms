import writeXlsxFile from 'write-excel-file/browser';
import type { TRF } from '@/types';
import { buildTRFWorkbook } from './trfWorkbook';

export const exportTRFToExcel = async (trf: TRF): Promise<void> => {
  const fileName = `TRF_${trf.trfNumber}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  await writeXlsxFile(buildTRFWorkbook([trf])).toFile(fileName);
};
