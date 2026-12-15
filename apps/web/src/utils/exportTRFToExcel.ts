import writeXlsxFile from 'write-excel-file/browser';
import { businessDate } from '@trf/shared';
import type { TRF } from '@/types';
import { buildTRFWorkbook } from './trfWorkbook';

export const exportTRFToExcel = async (trf: TRF): Promise<void> => {
  const fileName = `TRF_${trf.trfNumber}_${businessDate()}.xlsx`;
  await writeXlsxFile(buildTRFWorkbook([trf])).toFile(fileName);
};
