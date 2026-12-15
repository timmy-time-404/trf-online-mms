/**
 * Parses and checks the HR employee list (CSV export of the HR template) before anything is written.
 * Pure functions, so the rules are unit-tested; import-employees.ts does the database work.
 */

import { normalizeIndonesianPhone } from '@trf/shared';

export const IMPORT_ROLES = ['EMPLOYEE', 'ADMIN_DEPT', 'HOD', 'HR', 'PM', 'GA'] as const;
export type ImportRole = (typeof IMPORT_ROLES)[number];

/** Legacy templates without roster_code use the grade mapping; explicit source rosters win. */
const ROSTER_BY_GRADE: Record<string, string> = {
  gm: '4:2', srmanager: '4:2', manager: '4:2',
  asstmgr: '5:2', asstmanager: '5:2',
  supervisor: '6:2',
  officer: '8:2',
  nonstaff: '10:2',
};
export const rosterForGrade = (grade: string) => ROSTER_BY_GRADE[grade.toLowerCase().replace(/[^a-z]/g, '')];
const ROSTER_CODES = new Set(['4:2', '5:2', '6:2', '8:2', '10:2']);

const REQUIRED = ['employee_id', 'employee_name', 'department', 'position_title', 'first_join_date',
  'phone', 'email', 'grade_interval'] as const;

export interface ImportRow {
  line: number;
  employeeCode: string; name: string; department: string; section: string; jobTitle: string;
  joinDate: string; phone: string; email: string; pointOfHire: string; grade: string;
  rosterCode: string; role: ImportRole;
  source: { companyCode: string; supervisorCode: string; supervisorName: string; siteName: string; plannedD1: string; status: string };
}

/** RFC 4180 CSV. The delimiter is taken from the header: Excel in Indonesian locale writes ";". */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const header = source.slice(0, source.search(/\r?\n|$/));
  const delimiter = (header.match(/;/g)?.length ?? 0) > (header.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = []; let field = ''; let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

/** 08xxxxxxxxxx: digits only, a leading 62 country code becomes 0. */
export const normalizePhone = (value: string) => {
  const normalized = normalizeIndonesianPhone(value);
  return normalized ? `0${normalized.slice(2)}` : '';
};

export const isImportDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export function parseSourceStatus(value: string) {
  const match = /^(TRO|TRI|TO|TI|FB|OS|AL|BT|D)(\d+)?(?:\s*\(estimasi\))?$/i.exec(value.trim());
  const code = match?.[1]?.toUpperCase();
  return { code: code === 'TRO' ? 'TO' : code === 'TRI' ? 'TI' : code ?? 'UNKNOWN',
    dayNumber: match?.[2] ? Number(match[2]) : null, estimated: /estimasi/i.test(value) };
}

export function validateImport(text: string): { rows: ImportRow[]; errors: string[]; warnings: string[] } {
  const [header, ...body] = parseCsv(text);
  const errors: string[] = []; const warnings: string[] = [];
  if (!header) return { rows: [], errors: ['File kosong.'], warnings };
  const columns = header.map((name) => name.trim().toLowerCase());
  const missing = REQUIRED.filter((name) => !columns.includes(name));
  if (missing.length) return { rows: [], errors: [`Kolom wajib tidak ada: ${missing.join(', ')}.`], warnings };
  const rows: ImportRow[] = [];
  const codes = new Set<string>();
  body.forEach((cells, index) => {
    const line = index + 2;
    const get = (name: string) => {
      const value = (cells[columns.indexOf(name)] ?? '').trim();
      return value.toLowerCase() === 'null' ? '' : value;
    };
    const problems: string[] = [];
    const employeeCode = get('employee_id');
    if (!/^\d{7}$/.test(employeeCode)) problems.push(`employee_id "${employeeCode}" harus 7 digit`);
    else if (codes.has(employeeCode)) problems.push(`employee_id ${employeeCode} ganda`);
    codes.add(employeeCode);
    for (const name of ['employee_name', 'department', 'position_title'] as const)
      if (!get(name)) problems.push(`${name} kosong`);
    const joinDate = get('first_join_date');
    if (!isImportDate(joinDate)) problems.push(`first_join_date "${joinDate}" harus YYYY-MM-DD`);
    const phone = normalizePhone(get('phone'));
    if (!/^0\d{8,13}$/.test(phone)) problems.push(`phone "${get('phone')}" tidak valid`);
    const email = get('email').toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push(`email "${email}" tidak valid`);
    const grade = get('grade_interval');
    const explicitRoster = columns.includes('roster_code');
    const rosterCode = explicitRoster ? get('roster_code') : rosterForGrade(grade);
    if (explicitRoster && !ROSTER_CODES.has(rosterCode!)) problems.push(`roster_code "${rosterCode}" harus 4:2, 5:2, 6:2, 8:2, atau 10:2`);
    else if (!rosterCode) problems.push(`grade_interval "${grade}" tidak dikenal`);
    const source = { companyCode: get('company_id'), supervisorCode: get('supervisor_id'), supervisorName: get('supervisor_name'),
      siteName: get('site_location_id'), plannedD1: get('planned_d1'), status: get('employee_status') };
    if (source.plannedD1 && !isImportDate(source.plannedD1)) problems.push(`Planned_D1 "${source.plannedD1}" harus YYYY-MM-DD`);
    if (source.plannedD1 && !source.siteName) problems.push('site_location_id wajib bila Planned_D1 diisi');
    if (source.supervisorCode && !/^\d{7}$/.test(source.supervisorCode)) problems.push('supervisor_id harus 7 digit');
    if (Object.values(source).some(value => value.length > 200)) problems.push('Kolom sumber maksimal 200 karakter');
    const roleValue = get('app_role').toUpperCase() || 'EMPLOYEE';
    if (!(IMPORT_ROLES as readonly string[]).includes(roleValue)) problems.push(`app_role "${roleValue}" tidak dikenal`);
    if (problems.length) { errors.push(`Baris ${line}: ${problems.join('; ')}.`); return; }
    rows.push({ line, employeeCode, name: get('employee_name'), department: get('department'), section: get('section'),
      jobTitle: get('position_title'), joinDate, phone, email, pointOfHire: get('point_of_hire'), grade,
      rosterCode: rosterCode!, role: roleValue as ImportRole, source });
  });
  // Without a HOD and an Admin Dept, TRFs of a department stop at the first step.
  // Grouped like normalize_department (D6): case and surrounding spaces do not matter.
  const departments = new Map<string, { name: string; roles: Set<ImportRole> }>();
  for (const row of rows) {
    const key = row.department.toLowerCase();
    const entry = departments.get(key) ?? { name: row.department, roles: new Set<ImportRole>() };
    departments.set(key, entry); entry.roles.add(row.role);
  }
  for (const { name, roles } of departments.values()) for (const role of ['ADMIN_DEPT', 'HOD'] as const)
    if (!roles.has(role)) warnings.push(`Department "${name}" belum punya ${role}.`);
  for (const role of ['HR', 'PM', 'GA'] as const)
    if (!rows.some((row) => row.role === role)) warnings.push(`Belum ada akun ${role}.`);
  return { rows, errors, warnings };
}

/** Second login for an approver who also travels: `1234567.hod`, same email and first password. */
export const roleUsername = (employeeCode: string, role: ImportRole) => `${employeeCode}.${role.toLowerCase()}`;
