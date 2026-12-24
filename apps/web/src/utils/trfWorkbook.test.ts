// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/browser';
import { unzipSync } from 'fflate';
import type { TRF } from '@/types';
import { buildTRFWorkbook } from './trfWorkbook';

it('exports submission timestamps as WITA calendar dates', () => {
  const trf = { trfNumber:'TRF-WITA',submittedAt:'2026-12-02T16:30:00Z' } as TRF;
  expect(buildTRFWorkbook([trf])[0].data[1][12]).toBe('2026-12-03');
});

function workbookRows(bytes: Uint8Array, sheetNumber: number): string[][] {
  const files = unzipSync(bytes);
  const stringsXml = new TextDecoder().decode(files['xl/sharedStrings.xml']);
  const strings = [...new DOMParser().parseFromString(stringsXml, 'text/xml').querySelectorAll('si')]
    .map(item => item.textContent ?? '');
  const xml = new TextDecoder().decode(files[`xl/worksheets/sheet${sheetNumber}.xml`]);
  const document = new DOMParser().parseFromString(xml, 'text/xml');
  return [...document.querySelectorAll('sheetData > row')].map(row =>
    [...row.querySelectorAll('c')].map(cell => cell.getAttribute('t') === 's'
      ? strings[Number(cell.textContent)]
      : cell.textContent ?? ''),
  );
}

async function workbookBytes(trfs: TRF[]): Promise<Uint8Array> {
  const blob = await writeXlsxFile(buildTRFWorkbook(trfs)).toBlob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

const fullTRF = {
  trfNumber: 'TRF-MULTI', employeeId: 'employee-1', travelPurpose: 'LEGACY',
  startDate: '2026-01-01', endDate: '2026-01-02', status: 'SUBMITTED',
  lumpsumAmount: 125000, lumpsumCurrency: 'IDR',
  purposeEntries: [
    { id: '1', travelPurpose: 'TRAINING', startDate: '2026-02-01', endDate: '2026-02-03', purposeRemarks: 'Course A' },
    { id: '2', travelPurpose: 'MEETING', startDate: '2026-03-04', endDate: '2026-03-05', purposeRemarks: 'Client B' },
  ],
  accommodations: [
    { hotelName: 'Hotel Alpha', checkInDate: '2026-02-01', checkOutDate: '2026-02-03' },
    { hotelName: 'Hotel Beta', checkInDate: '2026-03-04', checkOutDate: '2026-03-05' },
  ],
  travelArrangements: [
    { travelType: 'TRAVEL_OUT', arrangementType: 'COMPANY', transportation: 'FLIGHT', travelDate: '2026-02-01', fromLocation: 'Balikpapan', toLocation: 'Jakarta', specialArrangement: false },
    { travelType: 'TRAVEL_IN', arrangementType: 'COMPANY', transportation: 'CAR', travelDate: '2026-03-04', fromLocation: 'Jakarta', toLocation: 'Bandung', specialArrangement: true, justification: 'Equipment' },
    { travelType: 'TRAVEL_IN', arrangementType: 'COMPANY', transportation: 'FLIGHT', travelDate: '2026-03-05', fromLocation: 'Bandung', toLocation: 'Balikpapan', specialArrangement: false },
  ],
} as unknown as TRF;

describe('TRF Excel workbook', () => {
  it('opens a multi-entry workbook with every source record once and lumpsum once', async () => {
    const bytes = await workbookBytes([fullTRF]);
    const sheets = [1, 2, 3, 4].map(index => workbookRows(bytes, index));
    expect(sheets.map(rows => rows.length - 1)).toEqual([1, 2, 2, 3]);
    expect(sheets[0].flat().filter(value => value === '125000')).toHaveLength(1);
    expect(sheets[1].flat()).toEqual(expect.arrayContaining(['TRAINING', 'MEETING', '2026-02-01', '2026-03-04']));
    expect(sheets[2].flat()).toEqual(expect.arrayContaining(['Hotel Alpha', 'Hotel Beta']));
    expect(sheets[3].flat()).toEqual(expect.arrayContaining(['Balikpapan', 'Jakarta', 'Bandung', 'Equipment']));
    expect(sheets[3].slice(1).filter(row => row.includes('TRAVEL_IN'))).toHaveLength(2);
  });

  it('uses legacy fields and keeps an empty TRF in bulk without fabricating child rows', async () => {
    const legacy = {
      ...fullTRF, trfNumber: 'TRF-LEGACY', purposeEntries: [], accommodations: [],
      accommodation: { hotelName: 'Legacy Inn', checkInDate: '2026-01-01', checkOutDate: '2026-01-02' },
      travelArrangements: [], lumpsumAmount: 0,
    } as TRF;
    const empty = {
      ...legacy, trfNumber: 'TRF-EMPTY', accommodation: undefined,
      travelPurpose: '', startDate: '', endDate: '', lumpsumAmount: undefined,
    } as TRF;
    const bytes = await workbookBytes([legacy, empty]);
    const sheets = [1, 2, 3, 4].map(index => workbookRows(bytes, index));
    expect(sheets.map(rows => rows.length - 1)).toEqual([2, 1, 1, 0]);
    expect(sheets[0][1]).toContain('0');
    expect(sheets[1][1]).toContain('LEGACY');
    expect(sheets[2][1]).toContain('Legacy Inn');
  });
});
