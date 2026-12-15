import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { openDatabase } from './connection.ts';
import { isImportDate, roleUsername, validateImport } from './employee-import.ts';
import { assertPhoneDeliveryConfiguration } from '../config.ts';
import { syncEmployeeSource } from './sync-employee-source.ts';

/**
 * Imports the HR employee list (docs/deployment.md, "Import data karyawan").
 *
 * Adds missing departments to the master data. Per employee: the employee, an EMPLOYEE login (default username from the name;
 * first password = employee ID, changed at first login) and the explicit roster or legacy grade fallback. HR sets the site
 * and D1 in Employee Management > Edit, which creates the first cycle. An app_role other than EMPLOYEE
 * adds a second login (`<id>.<role>`) on the same email.
 *
 * Dry run unless IMPORT_APPLY=1. All or nothing: any invalid row stops the import before writing.
 * Employees and usernames that already exist are skipped, so it can be run again.
 */
const file = process.env.IMPORT_FILE;
if (!file) throw new Error('Set IMPORT_FILE to the CSV export of the HR template.');
const apply = process.env.IMPORT_APPLY === '1';
if (apply) assertPhoneDeliveryConfiguration();
const actorUsername = process.env.IMPORT_ACTOR ?? 'superadmin';

const input = readFileSync(file, 'utf8');
const sourceHash = createHash('sha256').update(input).digest('hex');
const syncExisting = process.env.IMPORT_SYNC === '1';
const planCycles = process.env.IMPORT_PLAN_CYCLES === '1';
const sourceAsOfDate = process.env.IMPORT_SOURCE_AS_OF ?? '';
const { rows, errors, warnings } = validateImport(input);
for (const warning of warnings) console.log(`Peringatan: ${warning}`);
if (errors.length) {
  for (const error of errors) console.error(error);
  console.error(`${errors.length} baris tidak valid. Tidak ada yang disimpan.`);
  process.exit(1);
}

if ((sourceAsOfDate && !isImportDate(sourceAsOfDate)) || (rows.some(row => row.source.status) && !sourceAsOfDate))
  throw new Error('Set IMPORT_SOURCE_AS_OF=YYYY-MM-DD sesuai tanggal acuan status dari HR, bukan otomatis tanggal impor.');
const db = openDatabase();
const summary = { departments: 0, employees: 0, roleAccounts: 0, skippedEmployees: 0, skippedRoleAccounts: 0,
  sourceRecords: 0, sites: 0, rosterUpdates: 0, plannedCycles: 0 };
class DryRun extends Error {}
try {
  await db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('EMPLOYEE_IMPORT',0))`;
    const [actor] = await tx<{ id: string }[]>`select id from public.users
      where username=${actorUsername} and role in ('SUPER_ADMIN','HR') and is_active`;
    if (!actor) throw new Error(`IMPORT_ACTOR "${actorUsername}" harus akun SUPER_ADMIN atau HR yang aktif.`);
    const patterns = new Map((await tx<{ id: string; code: string }[]>`select id,code from public.roster_patterns
      where coalesce(is_active,true)`).map((pattern) => [pattern.code, pattern.id]));
    // Employee Management only accepts departments from the master data, so HR could not edit them otherwise.
    for (const department of new Set(rows.map((row) => row.department))) {
      const [known] = await tx`select 1 from public.reference_master where category='DEPARTMENT'
        and coalesce(is_active,true) and public.normalize_department(name)=public.normalize_department(${department})`;
      if (known) continue;
      await tx`insert into public.reference_master(category,name,is_active) values ('DEPARTMENT',${department},true)`;
      summary.departments++;
    }
    for (const row of rows) {
      const [existing] = await tx`select id from public.employees where employee_code=${row.employeeCode}`;
      let employeeId = existing?.id as string | undefined;
      if (existing) summary.skippedEmployees++;
      else {
        const passwordHash = await hash(row.employeeCode);
        const patternId = patterns.get(row.rosterCode);
        if (!patternId) throw new Error(`Roster ${row.rosterCode} belum ada; jalankan bootstrap-production dulu.`);
        const [taken] = await tx`select 1 from public.users where lower(username)=lower(${row.employeeCode})`;
        if (taken) throw new Error(`Baris ${row.line}: username ${row.employeeCode} sudah dipakai akun lain.`);
        const [employee] = await tx<{ id: string }[]>`insert into public.employees(employee_code,employee_name,employee_type,
            email,phone,department,section,job_title,join_date,point_of_hire,is_active)
          values (${row.employeeCode},${row.name},'EMPLOYEE',${row.email},${row.phone},${row.department},${row.section},
            ${row.jobTitle},${row.joinDate},${row.pointOfHire},true) returning id`;
        const [user] = await tx<{ id: string }[]>`insert into public.users(username,email,role,employee_id,department,
            password_hash,must_change_password,is_active)
          values (${row.employeeCode},${row.email},'EMPLOYEE',${employee!.id},${row.department},${passwordHash},true,true)
          returning id`;
        employeeId = employee!.id;
        await tx`update public.employees set user_id=${user!.id} where id=${employee!.id}`;
        // Effective from the join date until HR sets D1; the edit then moves it to D1 and creates the cycle.
        await tx`insert into public.employee_roster_assignments(employee_id,roster_pattern_id,effective_from,
            source_type,source_reference,assigned_by_user_id,remarks)
          values (${employee!.id},${patternId},${row.joinDate},'INITIAL_IMPORT',${`EMPLOYEE_IMPORT:${row.employeeCode}`},
            ${actor.id},${`Import HR: grade ${row.grade}. Site dan D1 diisi lewat Employee Management.`})`;
        await tx`insert into public.employee_management_audit(operation_key,action,employee_id,employee_code_snapshot,
            actor_user_id,after_data)
          values (${`EMPLOYEE_IMPORT:${row.employeeCode}`},'CREATE',${employee!.id},${row.employeeCode},${actor.id},
            ${tx.json({ source: 'EMPLOYEE_IMPORT', employeeCode: row.employeeCode, department: row.department,
              grade: row.grade, rosterCode: row.rosterCode, role: row.role, sourceData: row.source })})`;
        summary.employees++;
      }
      if (syncExisting || !existing) {
        const synced = await syncEmployeeSource(tx, row, employeeId!, actor.id, sourceHash, { planCycles, sourceAsOfDate });
        for (const key of ['sourceRecords', 'sites', 'rosterUpdates', 'plannedCycles'] as const) summary[key] += synced[key];
      }
      if (row.role === 'EMPLOYEE') continue;
      const username = roleUsername(row.employeeCode, row.role);
      const [account] = await tx`select 1 from public.users where lower(username)=lower(${username})`;
      if (account) { summary.skippedRoleAccounts++; continue; }
      const passwordHash = await hash(row.employeeCode);
      await tx`insert into public.users(username,email,role,department,password_hash,must_change_password,is_active)
        values (${username},${row.email},${row.role},${row.department},${passwordHash},true,true)`;
      summary.roleAccounts++;
    }
    if (!apply) throw new DryRun();
  });
  console.log(`Import selesai: ${JSON.stringify(summary)}`);
} catch (error) {
  if (error instanceof DryRun) console.log(`Dry run, tidak ada yang disimpan: ${JSON.stringify(summary)}. Set IMPORT_APPLY=1 untuk menyimpan.`);
  else {
    console.error('Import gagal, tidak ada yang disimpan:', error instanceof Error ? error.message : 'unknown error');
    process.exitCode = 1;
  }
} finally {
  await db.end();
}
