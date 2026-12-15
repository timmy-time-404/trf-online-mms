import type postgres from 'postgres';
import type { ImportRow } from './employee-import.ts';
import { normalizePhone } from './employee-import.ts';

/** Reconciles initial HR data only. Established travel/attendance is managed by Employee Management. */
export async function syncEmployeeSource(tx: postgres.TransactionSql, row: ImportRow, employeeId: string, actorId: string, sourceHash: string,
  { planCycles = false, sourceAsOfDate = '' }: { planCycles?: boolean; sourceAsOfDate?: string } = {}) {
  const operationKey = `EMPLOYEE_SOURCE:${sourceHash}:${sourceAsOfDate || 'UNDATED'}:${row.employeeCode}:${planCycles ? 'PLAN' : 'PROFILE'}`;
  const counts = { sourceRecords: 0, sites: 0, rosterUpdates: 0, plannedCycles: 0 };
  if ((await tx`select 1 from employee_management_audit where operation_key=${operationKey}`).length) return counts;
  const [employee] = await tx`select *,join_date::text from employees where id=${employeeId} for update`;
  if (!employee || !employee.is_active) throw new Error(`Baris ${row.line}: Employee tidak aktif atau tidak ditemukan.`);
  const fields = { employee_name: row.name, email: row.email, department: row.department, section: row.section,
    job_title: row.jobTitle, join_date: row.joinDate, point_of_hire: row.pointOfHire };
  for (const [key, value] of Object.entries(fields)) {
    const current = key === 'join_date' ? String(employee[key]).slice(0, 10) : String(employee[key] ?? '').trim();
    if (current !== value) throw new Error(`Baris ${row.line}: profil ${key} berbeda. Rekonsiliasi profil melalui Employee Management sebelum sinkronisasi roster.`);
  }
  if (normalizePhone(String(employee.phone ?? '')) !== row.phone)
    throw new Error(`Baris ${row.line}: nomor telepon berbeda. Rekonsiliasi melalui Employee Management agar verifikasi nomor tetap terjaga.`);
  const [pattern] = await tx`select id,site_days,leave_days from roster_patterns where code=${row.rosterCode} and coalesce(is_active,true)`;
  if (!pattern) throw new Error(`Baris ${row.line}: pola roster tidak tersedia.`);
  const assignments = await tx`select * from employee_roster_assignments where employee_id=${employeeId} and effective_to is null for update`;
  if (assignments.length !== 1) throw new Error(`Baris ${row.line}: diperlukan satu penugasan roster aktif.`);
  const assignment = assignments[0]!;
  const cycles = await tx`select *,planned_site_in::text from employee_site_cycles where employee_id=${employeeId} order by cycle_number for update`;
  const [usage] = await tx`select exists(select 1 from trfs where employee_id=${employeeId}) or
    exists(select 1 from employee_os_ledger where employee_id=${employeeId}) as used`;
  if (assignment.roster_pattern_id !== pattern.id) {
    if (assignment.source_type !== 'INITIAL_IMPORT' || cycles.length || usage!.used)
      throw new Error(`Baris ${row.line}: roster sudah digunakan. Ubah melalui Employee Management; riwayat tidak boleh ditimpa.`);
    await tx`update employee_roster_assignments set roster_pattern_id=${pattern.id},updated_at=now() where id=${assignment.id}`;
    counts.rosterUpdates++;
  }
  let site: postgres.Row | undefined;
  if (row.source.siteName) {
    const found = await tx`select id,name,code,is_active from locations where type='SITE'
      and lower(btrim(name))=lower(btrim(${row.source.siteName}))`;
    if (found.length > 1 || (found[0] && !found[0].is_active)) throw new Error(`Baris ${row.line}: SITE ambigu atau tidak aktif.`);
    site = found[0];
    if (!site) {
      const code = row.source.siteName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
      if (!code || (await tx`select 1 from locations where type='SITE' and upper(btrim(code))=${code}`).length)
        throw new Error(`Baris ${row.line}: kode SITE harus direkonsiliasi.`);
      [site] = await tx`insert into locations(name,type,code,is_active) values (${row.source.siteName},'SITE',${code},true) returning id,name,code,is_active`;
      counts.sites++;
    }
  }
  if (planCycles && row.source.plannedD1 && site) {
    if (cycles.length) {
      const identical = cycles.length === 1 && cycles[0]!.status === 'PLANNED' && !cycles[0]!.actual_site_in &&
        String(cycles[0]!.planned_site_in).slice(0, 10) === row.source.plannedD1 && cycles[0]!.site_location_id === site.id &&
        cycles[0]!.roster_assignment_id === assignment.id;
      if (!identical) throw new Error(`Baris ${row.line}: siklus sudah tersedia; tanggal dan kehadiran tidak boleh ditimpa oleh impor.`);
    } else {
      if (usage!.used) throw new Error(`Baris ${row.line}: employee sudah memiliki transaksi; jadwal perlu ditinjau HR.`);
      await tx`insert into employee_site_cycles(employee_id,roster_assignment_id,site_location_id,cycle_number,
        planned_site_in,planned_site_out,planned_leave_start,planned_leave_end,status,source_type,source_reference,created_by_user_id,remarks)
        values (${employeeId},${assignment.id},${site.id},1,${row.source.plannedD1}::date,
        ${row.source.plannedD1}::date+${pattern.site_days}::int,${row.source.plannedD1}::date+${pattern.site_days}::int,
        ${row.source.plannedD1}::date+${pattern.site_days}::int+${pattern.leave_days}::int-1,
        'PLANNED','BASELINE_MANIFEST',${operationKey},${actorId},'Jadwal dari file HR; kedatangan aktual memerlukan konfirmasi terpisah.')`;
      counts.plannedCycles++;
    }
  }
  await tx`insert into employee_management_audit(operation_key,action,employee_id,employee_code_snapshot,actor_user_id,before_data,after_data)
    values (${operationKey},'UPDATE',${employeeId},${row.employeeCode},${actorId},
    ${tx.json({ rosterAssignmentId: assignment.id, rosterPatternId: assignment.roster_pattern_id })},
    ${tx.json({ sourceHash, sourceAsOfDate: sourceAsOfDate || null, source: row.source, grade: row.grade, rosterCode: row.rosterCode, rosterPatternId: pattern.id,
      site: site ? { id: site.id, name: site.name, code: site.code, created: counts.sites === 1 } : null,
      statusInterpretation: 'SOURCE_ONLY_NOT_ACTUAL_ATTENDANCE', plannedCyclesCreated: counts.plannedCycles })})`;
  counts.sourceRecords++;
  return counts;
}
