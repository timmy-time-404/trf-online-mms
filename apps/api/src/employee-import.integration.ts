import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { businessDate } from '@trf/shared';
import { openDatabase } from './db/connection.ts';
import { transitionEmployeeLogins, type LoginTransition } from './db/transition-employee-logins.ts';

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
  check(Number((await db`select count(*) as n from locations where type='SITE'`)[0]!.n) === 0);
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
  check(Number((await db`select count(*) as n from locations where type='SITE'`)[0]!.n) === 1);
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
  // Exercise the operator transition on an unused legacy primary login, preserving credentials and identity.
  await db`delete from users where email='numeric-legacy@example.invalid'`;
  await db`update users set username='9000001' where id=${user!.id}`;
  await db`insert into users(username,email,role,is_active) values ('SOURCE.EMPLOYEE','name-collision@example.invalid','GA',false)`;
  const idsFile=resolve(folder,'employee-ids.txt');
  await writeFile(idsFile,'9000001\n');
  const transition = (apply=false,digest='') => spawnSync(process.execPath,[resolve(import.meta.dirname,'db/transition-employee-logins-cli.js')],{
    env:{...process.env,LOGIN_TRANSITION_IDS_FILE:idsFile,LOGIN_TRANSITION_ACTOR:'source_admin',
      LOGIN_TRANSITION_APPLY:apply?'1':'0',LOGIN_TRANSITION_EXPECTED_SHA256:digest},encoding:'utf8',timeout:60000,
  });
  let preview=transition(); assert.equal(preview.status,0,preview.stderr);
  const plan=JSON.parse(preview.stdout) as {digest:string;changes:{username:string}[]};
  assert.equal(plan.changes[0]!.username,'source.employee.9000001');
  check((await db`select username from users where id=${user!.id}`)[0]!.username==='9000001');
  check(Number((await db`select count(*) as n from admin_audit`)[0]!.n)===0);
  assert.equal(JSON.parse(transition().stdout).digest,plan.digest,'preview is deterministic');
  class PlanRollback extends Error { constructor(readonly plan:LoginTransition) { super('Preview rollback'); } }
  let otherTarget:LoginTransition | undefined;
  try {
    await db.begin(async tx => {
      const preview = await transitionEmployeeLogins(tx,'source_admin',['9000001'],{host:'other-environment.invalid',port:Number(process.env.DB_PORT ?? 5432)});
      throw new PlanRollback(preview);
    });
  } catch(error) { if (!(error instanceof PlanRollback)) throw error; otherTarget=error.plan; }
  assert.ok(otherTarget?.target.clusterId && otherTarget.target.databaseOid);
  assert.notEqual(otherTarget.digest,plan.digest,'target identity participates in approval digest');
  const wrongTarget=transition(true,otherTarget.digest);
  assert.notEqual(wrongTarget.status,0,'a different connection target cannot reuse the reviewed digest');
  assert.match(wrongTarget.stderr,/Preview berubah/);
  check((await db`select username from users where id=${user!.id}`)[0]!.username==='9000001');
  await writeFile(idsFile,'9000001\n9999999\n');
  assert.notEqual(transition().status,0,'a missing employee aborts the complete selection');
  await writeFile(idsFile,'9000001\n9000001\n');
  assert.notEqual(transition().status,0,'duplicate employee IDs are rejected');
  await writeFile(idsFile,'9000001\n');
  await db`update users set must_change_password=true where username='source_admin'`;
  assert.notEqual(transition().status,0,'an actor with an initial password cannot authorize a transition');
  await db`update users set must_change_password=false where username='source_admin'`;
  await db`update users set role='HR' where username='source_admin'`;
  assert.notEqual(transition().status,0,'HR cannot authorize the operator transition');
  await db`update users set role='SUPER_ADMIN' where username='source_admin'`;
  assert.notEqual(transition(true,'0'.repeat(64)).status,0,'stale approval digest must roll back');
  check((await db`select username from users where id=${user!.id}`)[0]!.username==='9000001');
  await db`insert into app_login_attempts(user_id,identifier_hash,succeeded) values (${user!.id},${'b'.repeat(64)},true)`;
  preview=transition(); assert.notEqual(preview.status,0,'successful login history must prevent transition');
  await db`delete from app_login_attempts where identifier_hash=${'b'.repeat(64)}`;
  const [session]=await db`insert into app_sessions(user_id,token_hash,created_at,expires_at)
    values (${user!.id},${'a'.repeat(64)},now()-interval '2 days',now()-interval '1 day') returning id`;
  assert.notEqual(transition().status,0,'even historical sessions prevent unused-account transition');
  await db`delete from app_sessions where id=${session!.id}`;
  const applied=transition(true,plan.digest); assert.equal(applied.status,0,applied.stderr);
  const [transitioned]=await db`select username,password_hash,must_change_password,employee_id,account_employee_id from users where id=${user!.id}`;
  check(transitioned!.username==='source.employee.9000001');
  check(transitioned!.password_hash===user!.password_hash && transitioned!.must_change_password===user!.must_change_password);
  check(transitioned!.employee_id===employee!.id && transitioned!.account_employee_id===employee!.id);
  check(Number((await db`select count(*) as n from admin_audit where entity_id=${user!.id}`)[0]!.n)===1);
  const [audit]=await db`select before_data,after_data from admin_audit where entity_id=${user!.id}`;
  assert.deepEqual(audit!.before_data,{username:'9000001'});
  assert.deepEqual(audit!.after_data,{username:'source.employee.9000001',source:'EMPLOYEE_LOGIN_TRANSITION'});
  assert.notEqual(transition(true,plan.digest).status,0,'applied plans cannot silently rename again');
  console.log(`Employee source import integration passed: ${checks} checks; explicit roster, dry-run rollback, planned-only cycles, raw source, replay and credential preservation.`);
} finally { await db.end(); await rm(folder, { recursive: true, force: true }); }
