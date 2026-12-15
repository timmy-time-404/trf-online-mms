import { describe, expect, it } from 'vitest';
import { normalizePhone, parseCsv, parseSourceStatus, rosterForGrade, roleUsername, validateImport } from './employee-import.ts';

const header = 'employee_id,employee_name,department,position_title,first_join_date,phone,point_of_hire,email,section,grade_interval,app_role';
const line = (overrides: Record<string, string> = {}) => {
  const row = { employee_id: '9100001', employee_name: 'Contoh Karyawan', department: 'Contoh Dept', position_title: 'Staf',
    first_join_date: '2026-05-09', phone: '+62 812-0000-0001', point_of_hire: 'Kota Contoh', email: 'Contoh@Example.com',
    section: 'null', grade_interval: 'Officer', app_role: '', ...overrides };
  return Object.values(row).join(',');
};

describe('employee import', () => {
  it('keeps daily source codes, travel aliases and estimates distinct from operational attendance', () => {
    expect(parseSourceStatus('D23')).toEqual({ code: 'D', dayNumber: 23, estimated: false });
    expect(parseSourceStatus('D7 (estimasi)')).toEqual({ code: 'D', dayNumber: 7, estimated: true });
    expect(['TRO1', 'TRI2', 'FB', 'OS', 'AL', 'BT'].map(value => parseSourceStatus(value).code)).toEqual(['TO', 'TI', 'FB', 'OS', 'AL', 'BT']);
    expect(parseSourceStatus('unconfirmed')).toEqual({ code: 'UNKNOWN', dayNumber: null, estimated: false });
  });
  it('uses the supplied roster instead of deriving it from grade', () => {
    const result = validateImport(`${header},roster_code\n${line()},6:2`);
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({ grade: 'Officer', rosterCode: '6:2' });
  });

  it.each(['', '7:2', 'unknown'])('rejects explicit roster %j without falling back to grade', (roster) => {
    const result = validateImport(`${header},roster_code\n${line()},${roster}`);
    expect(result.rows).toEqual([]);
    expect(result.errors[0]).toMatch(/roster_code/);
  });

  it('retains source information without translating estimated status into attendance', () => {
    const result = validateImport(`${header},roster_code,company_id,supervisor_id,supervisor_name,site_location_id,Planned_D1,employee_status\n${line()},6:2,MMS,9100002,Supervisor Example,Pani,2026-12-26,D7 (estimasi)`);
    expect(result.errors).toEqual([]);
    expect(result.rows[0]?.source).toEqual({ companyCode: 'MMS', supervisorCode: '9100002', supervisorName: 'Supervisor Example',
      siteName: 'Pani', plannedD1: '2026-12-26', status: 'D7 (estimasi)' });
  });

  it('rejects invalid planned dates before any import can run', () => {
    const result = validateImport(`${header},Planned_D1\n${line()},2026-02-30`);
    expect(result.rows).toEqual([]);
    expect(result.errors[0]).toMatch(/Planned_D1/);
  });

  it('rejects phone text that the OTP sender cannot normalize', () => {
    const result = validateImport(`${header}\n${line({ phone: 'WA: 081200000001' })}`);
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0]).toMatch(/Baris 2: phone/);
  });

  it.each(['2026-13-01', '2026-00-01', '2026-02-30'])('reports invalid calendar date %s as a row error', (first_join_date) => {
    const result = validateImport(`${header}\n${line({ first_join_date })}`);
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0]).toMatch(/Baris 2: first_join_date/);
  });
  it('maps every grade from the owner decision to its roster', () => {
    expect(['GM', 'Sr Manager', 'Manager', 'Asst Mgr', 'Supervisor', 'Officer', 'Non-Staff'].map(rosterForGrade))
      .toEqual(['4:2', '4:2', '4:2', '5:2', '6:2', '8:2', '10:2']);
    expect(rosterForGrade('Director')).toBeUndefined();
  });

  it('normalizes Indonesian phone numbers to 08…', () => {
    expect(['+62 812-0000-0001', '6281200000002', '081 200 000 003', '0812-000-004'].map(normalizePhone))
      .toEqual(['081200000001', '081200000002', '081200000003', '0812000004']);
  });

  it('reads quoted fields and the semicolon delimiter Excel uses in Indonesian locale', () => {
    expect(parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\r\n')).toEqual([['a', 'b'], ['x;1', 'say "hi"']]);
  });

  it('accepts a valid row with defaults and cleaned values', () => {
    const { rows, errors } = validateImport(`${header}\n${line()}\n`);
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ employeeCode: '9100001', phone: '081200000001', email: 'contoh@example.com',
      section: '', rosterCode: '8:2', role: 'EMPLOYEE' });
  });

  it('rejects bad rows with their line number and keeps none of them', () => {
    const { rows, errors } = validateImport([header, line({ employee_id: '91000' }), line({ first_join_date: '09/05/2026' }),
      line({ employee_id: '9100002', grade_interval: 'Director', app_role: 'BOSS' }), line({ employee_id: '9100003' }),
      line({ employee_id: '9100003' })].join('\n'));
    expect(rows.map((row) => row.employeeCode)).toEqual(['9100003']);
    expect(errors).toEqual([
      'Baris 2: employee_id "91000" harus 7 digit.',
      'Baris 3: first_join_date "09/05/2026" harus YYYY-MM-DD.',
      'Baris 4: grade_interval "Director" tidak dikenal; app_role "BOSS" tidak dikenal.',
      'Baris 6: employee_id 9100003 ganda.',
    ]);
  });

  it('warns when a department has no HOD or Admin Dept, or HR/PM/GA is missing', () => {
    const { warnings } = validateImport(`${header}\n${line({ app_role: 'hod' })}\n`);
    expect(warnings).toEqual(['Department "Contoh Dept" belum punya ADMIN_DEPT.', 'Belum ada akun HR.',
      'Belum ada akun PM.', 'Belum ada akun GA.']);
  });

  it('refuses a file without the required columns', () => {
    expect(validateImport('employee_id,employee_name\n1,a').errors).toEqual([
      'Kolom wajib tidak ada: department, position_title, first_join_date, phone, email, grade_interval.']);
  });

  it('names the approver login after the employee ID and role', () => {
    expect(roleUsername('9100004', 'ADMIN_DEPT')).toBe('9100004.admin_dept');
  });
});
