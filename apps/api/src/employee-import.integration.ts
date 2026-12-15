import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { businessDate } from '@trf/shared';
import { openDatabase } from './db/connection.ts';

const db = openDatabase();
const folder = await mkdtemp(resolve(tmpdir(), 'trf-source-import-'));
const file = resolve(folder, 'employees.csv');
const header = 'employee_id,employee_name,department,position_title,first_join_date,phone,email,section,point_of_hire,grade_interval';
const profile = '9000001,Source Employee,Source Department,Officer,2026-01-01,081200000001,source@example.invalid,Source Section,Source City,Officer';
const date = businessDate(new Date());
let checks = 0;
const check = (condition: unknown) => { assert.ok(condition); checks++; };
const run = (apply: boolean, sync = false, planCycles = true) => spawnSync(process.execPath, [resolve(import.meta.dirname, 'db/import-employees.js')], {
  env: { ...process.env, IMPORT_FILE: file, IMPORT_ACTOR: 'source_admin', IMPORT_APPLY: apply ? '1' : '0', IMPORT_SYNC: sync ? '1' : '0',
    IMPORT_PLAN_CYCLES: planCycles ? '1' : '0', IMPORT_SOURCE_AS_OF: date, WA_MODE: 'all', PHONE_VERIFICATION: 'required' }, encoding: 'utf8', timeout: 60000,
});
try {
  const [database] = await db`select current_database() as name`;
  assert.ok(String(database!.name).endsWith('_test'), 'Use an isolated database ending in _test');
  await migrate(drizzle(db), { migrationsFolder: resolve(process.env.DB_MIGRATIONS_DIR ?? '../../db/migrations') });
  assert.equal(Number((await db`select count(*) as n from users`)[0]!.n), 0);
  await db`insert into users(username,email,role,must_change_password,is_active) values ('source_admin','source-admin@example.invalid','SUPER_ADMIN',false,true)`;
  await db`insert into users(username,email,role,is_active) values ('9000001','numeric-legacy@example.invalid','GA',false)`;
  await db`insert into roster_patterns(code,name,site_weeks,leave_weeks,is_active) values ('8:2','8:2',8,2,true),('6:2','6:2',6,2,true)`;
  await writeFile(file, `${header}\n${profile}\n`);
  let result = run(true); assert.equal(result.status, 0, result.stderr);
  const [employee] = await db`select * from employees where employee_code='9000001'`;
  const [user] = await db`select id,username,password_hash,must_change_password from users where employee_id=${employee!.id}`;
  assert.equal(user!.username, 'source.employee');
  check(user!.must_change_password);
  const sourceHeader = `${header},roster_code,company_id,supervisor_id,supervisor_name,site_location_id,Planned_D1,employee_status`;
  const sourceLine = `${profile},6:2,DEMO,9000002,Source Supervisor,Source Site,${date},D7 (estimasi)`;
  const source = `${sourceHeader}\n${sourceLine}\n`;
  await writeFile(file, source);
  result = run(false, true); assert.equal(result.status, 0, result.stderr);
  check(result.stdout.includes('"rosterUpdates":1'));
  check(Number((await db`select count(*) as n from locations`)[0]!.n) === 0);
  check(Number((await db`select count(*) as n from employee_site_cycles`)[0]!.n) === 0);
  result = run(true, true, false); assert.equal(result.status, 0, result.stderr);
  check(result.stdout.includes('"rosterUpdates":1'));
  check(Number((await db`select count(*) as n from employee_site_cycles`)[0]!.n) === 0);
  result = run(true, true); assert.equal(result.status, 0, result.stderr);
  check(result.stdout.includes('"plannedCycles":1'));
  const [assignment] = await db`select p.code from employee_roster_assignments a join roster_patterns p on p.id=a.roster_pattern_id where a.employee_id=${employee!.id}`;
  check(assignment!.code === '6:2');
  const [cycle] = await db`select * from employee_site_cycles where employee_id=${employee!.id}`;
  check(cycle!.status === 'PLANNED'); check(cycle!.actual_site_in === null); check(cycle!.actual_leave_start === null);
  check(Number((await db`select count(*) as n from employee_os_ledger`)[0]!.n) === 0);
  const [snapshot] = await db`select after_data from employee_management_audit where operation_key like 'EMPLOYEE_SOURCE:%'
    and after_data->'source'->>'companyCode'='DEMO'`;
  check(snapshot!.after_data.source.status === 'D7 (estimasi)');
  check(snapshot!.after_data.source.supervisorCode === '9000002');
  const auditCount = Number((await db`select count(*) as n from employee_management_audit`)[0]!.n);
  result = run(true, true); assert.equal(result.status, 0, result.stderr);
  check(result.stdout.includes('"rosterUpdates":0'));
  check(Number((await db`select count(*) as n from employee_management_audit`)[0]!.n) === auditCount);
  check(Number((await db`select count(*) as n from employee_site_cycles`)[0]!.n) === 1);
  await writeFile(file, source.replace('Source Site', 'Other Source Site').replace(`,${date},D7`, ',2099-01-01,D7'));
  result = run(true, true); check(result.status !== 0);
  check(Number((await db`select count(*) as n from locations`)[0]!.n) === 1);
  check(Number((await db`select count(*) as n from employee_management_audit`)[0]!.n) === auditCount);
  await db`update employee_site_cycles set status='ON_SITE',actual_site_in=${date} where id=${cycle!.id}`;
  await writeFile(file, source.replace(',6:2,DEMO,', ',8:2,DEMO,'));
  result = run(true, true); check(result.status !== 0);
  check(result.stderr.includes('riwayat tidak boleh ditimpa'));
  check((await db`select p.code from employee_roster_assignments a join roster_patterns p on p.id=a.roster_pattern_id where a.employee_id=${employee!.id}`)[0]!.code === '6:2');
  const [unchanged] = await db`select password_hash,must_change_password from users where id=${user!.id}`;
  check(unchanged!.password_hash === user!.password_hash); check(unchanged!.must_change_password === user!.must_change_password);
  check((await db`select username from users where id=${user!.id}`)[0]!.username === 'source.employee');
  check(Number((await db`select count(*) as n from users`)[0]!.n) === 3);
  check((await db`select username from users where email='numeric-legacy@example.invalid'`)[0]!.username === '9000001');
  console.log(`Employee source import integration passed: ${checks} checks; explicit roster, dry-run rollback, planned-only cycles, raw source, replay and credential preservation.`);
} finally { await db.end(); await rm(folder, { recursive: true, force: true }); }
