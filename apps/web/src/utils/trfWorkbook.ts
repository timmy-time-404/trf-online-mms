import type { TRF } from '@/types';
import { businessDate } from '@trf/shared';

type Cell = string | number;
type Sheet = { data: Cell[][]; sheet: string; columns: { width: number }[]; stickyRowsCount: number };

const value = (input: unknown): Cell => input === null || input === undefined || input === '' ? '-' : String(input);
const date = (input?: string): string => input ? input.slice(0, 10) : '-';

function sheet(name: string, headers: string[], rows: Cell[][]): Sheet {
  return {
    sheet: name,
    data: [headers, ...rows],
    columns: headers.map((header, index) => ({
      width: Math.min(45, Math.max(header.length, ...rows.map(row => String(row[index] ?? '').length)) + 2),
    })),
    stickyRowsCount: 1,
  };
}

/** One row per source record. Related records use TRF Number and never multiply each other. */
export function buildTRFWorkbook(trfs: TRF[]): Sheet[] {
  const summary: Cell[][] = [];
  const periods: Cell[][] = [];
  const accommodations: Cell[][] = [];
  const travel: Cell[][] = [];

  for (const trf of trfs) {
    const number = trf.trfNumber;
    summary.push([
      number, value(trf.employee?.tenant), value(trf.employee?.employeeCode ?? trf.employeeId),
      value(trf.employee?.employeeName), value(trf.employee?.jobTitle),
      value(trf.employee?.department ?? trf.department), value(trf.employee?.section),
      value(trf.employee?.pointOfHire), value(trf.employee?.email), value(trf.employee?.phone),
      date(trf.employee?.dateOfHire), value(trf.status), trf.submittedAt ? businessDate(new Date(trf.submittedAt)) : '-',
      trf.lumpsumAmount ?? '-', value(trf.lumpsumCurrency), value(trf.lumpsumNote),
    ]);

    const purposeEntries = trf.purposeEntries?.length
      ? trf.purposeEntries
      : trf.travelPurpose || trf.startDate || trf.endDate || trf.purposeRemarks
        ? [{ travelPurpose: trf.travelPurpose, startDate: trf.startDate, endDate: trf.endDate, purposeRemarks: trf.purposeRemarks }]
        : [];
    purposeEntries.forEach((entry, index) => periods.push([
      number, index + 1, value(entry.travelPurpose), date(entry.startDate), date(entry.endDate),
      value(entry.purposeRemarks),
    ]));

    const hotels = trf.accommodations?.length ? trf.accommodations : trf.accommodation ? [trf.accommodation] : [];
    hotels.forEach((hotel, index) => accommodations.push([
      number, index + 1, value(hotel.hotelName), date(hotel.checkInDate),
      date(hotel.checkOutDate), value(hotel.remarks),
    ]));

    (trf.travelArrangements ?? []).forEach((segment, index) => travel.push([
      number, index + 1, value(segment.travelType), value(segment.arrangementType),
      date(segment.travelDate), value(segment.transportation),
      value(segment.fromLocation), value(segment.toLocation),
      segment.specialArrangement ? 'Yes' : 'No', value(segment.justification), value(segment.remarks),
    ]));
  }

  return [
    sheet('TRF Summary', [
      'TRF Number', 'Company', 'Employee ID', 'Employee Name', 'Job Title', 'Department',
      'Section', 'Point of Hire', 'Email', 'Phone', 'Date of Hire', 'Status', 'Submitted At',
      'Lumpsum Amount', 'Lumpsum Currency', 'Lumpsum Note',
    ], summary),
    sheet('Travel Periods', ['TRF Number', 'No.', 'Travel Purpose', 'Start Date', 'End Date', 'Purpose Remarks'], periods),
    sheet('Accommodations', ['TRF Number', 'No.', 'Accommodation', 'Check-In Date', 'Check-Out Date', 'Remarks'], accommodations),
    sheet('Travel Segments', [
      'TRF Number', 'No.', 'Travel Type', 'Arrangement By', 'Travel Date', 'Transportation',
      'From', 'To', 'Special Arrangement', 'Justification', 'Remarks',
    ], travel),
  ];
}
