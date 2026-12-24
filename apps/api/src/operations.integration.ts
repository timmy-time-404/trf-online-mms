import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { hash, verify } from '@node-rs/argon2';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { USER_ROLES, TRF_STATUSES, addDays, businessDate, type UserRole } from '@trf/shared';
import { openDatabase } from './db/connection.ts';
import { seedDevelopmentFeatures } from './db/seed-features.ts';
import { createApp } from './app.ts';
import { ROSTER_ACTION_ROLES } from './modules/roster-operations/routes.ts';
import { RECALL_ACTION_ROLES } from './modules/early-recall-workflow/routes.ts';
import { EMPLOYEE_ACTION_ROLES } from './modules/employee-management/routes.ts';

const admin = openDatabase();
const observer = openDatabase();
let runtime: ReturnType<typeof postgres> | undefined;
let fixtureDatabase = false, checks = 0, context = '';
const origin = 'https://meong-mms.org';
const cookies = new Map<UserRole,string>(), userIds = new Map<UserRole,string>();
const password = `Aa9!${randomBytes(24).toString('base64url')}`;
try {
  const [database] = await admin`select current_database() as name`;
  assert.ok(database?.name.endsWith('_test'), 'Use an isolated disposable database ending in _test');
  assert.ok(database);
  await migrate(drizzle(admin), { migrationsFolder: resolve(process.env.DB_MIGRATIONS_DIR ?? '../../db/migrations') });
  assert.equal((await admin`select count(*)::int as total from public.users`)[0]?.total, 0, 'Use an empty dedicated database');
  assert.equal((await admin`select count(*)::int as total from public.trfs`)[0]?.total, 0, 'Use an empty dedicated database');
  fixtureDatabase = true;
  const runtimePassword = randomBytes(32).toString('hex');
  const [exists] = await admin`select 1 from pg_roles where rolname='trf_wp4_test_runtime'`;
  await admin.unsafe(`${exists ? 'ALTER' : 'CREATE'} ROLE trf_wp4_test_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${runtimePassword}'`);
  await admin`grant trf_auth_runtime to trf_wp4_test_runtime`;
  runtime = postgres({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5432), database: database.name,
    username: 'trf_wp4_test_runtime', password: runtimePassword, max: 4, prepare: false, onnotice: () => {} });
  assert.equal((await runtime`select has_column_privilege(current_user,'public.users','password_hash','UPDATE') as allowed`)[0]?.allowed,false);
  assert.equal((await runtime`select has_function_privilege(current_user,'public.generate_early_recall_os(uuid)','EXECUTE') as allowed`)[0]?.allowed,false);
  const app = createApp(runtime, origin);
  const passwordHash = await hash(password);
  const [owner] = await admin`insert into public.employees(employee_code,employee_name,department,phone,email)
    values ('TEST-EMPLOYEE','Dummy EMPLOYEE','HRMD','082398454988','employee_dummy@example.invalid') returning id`;
  const [other] = await admin`insert into public.employees(employee_code,employee_name,department,phone)
    values ('WP4-OTHER','Other Department','Survey','087896323613') returning id`;
  const [pic] = await admin`insert into public.employees(employee_code,employee_name,department)
    values ('WP4-PIC','Role Account PIC','Approver Fixtures') returning id`;
  for (const role of USER_ROLES) {
    const id = randomUUID(), token = randomBytes(32).toString('base64url');
    await admin`insert into public.users(id,username,email,role,department,employee_id,password_hash,account_employee_id,is_active,must_change_password)
      values (${id},${role === 'EMPLOYEE' ? 'employee_dummy' : id},${role === 'EMPLOYEE' ? 'employee_dummy@example.invalid' : id + '@example.invalid'},
        ${role},'HRMD',${role === 'EMPLOYEE' ? owner!.id : null},${passwordHash},${role === 'EMPLOYEE' ? owner!.id : pic!.id},true,false)`;
    userIds.set(role,id); cookies.set(role,'__Host-trf-session=' + token);
    await admin`insert into public.app_sessions(user_id,token_hash,expires_at)
      values (${id},${createHash('sha256').update(token).digest('hex')},now()+interval '30 minutes')`;
  }
  await admin`update public.employees set user_id=${userIds.get('EMPLOYEE')!} where id=${owner!.id}`;
  await admin`insert into public.reference_master(category,code,name) values ('DEPARTMENT','HRMD','HRMD')`;
  await admin`set trf.environment=''`;
  await assert.rejects(seedDevelopmentFeatures(admin,'trf-development-dummy-only'), /refuses databases/);
  await admin.unsafe(`ALTER DATABASE "${database.name.replaceAll('"','""')}" SET trf.environment='development'`);
  await admin`set trf.environment='development'`;
  await assert.rejects(seedDevelopmentFeatures(admin,undefined), /confirmation/);
  await seedDevelopmentFeatures(admin,'trf-development-dummy-only');
  const seedCounts = await admin`select (select count(*) from public.locations)::int as locations,
    (select count(*) from public.employee_roster_assignments)::int as assignments,(select count(*) from public.employee_site_cycles)::int as cycles`;
  await seedDevelopmentFeatures(admin,'trf-development-dummy-only');
  assert.deepEqual(await admin`select (select count(*) from public.locations)::int as locations,
    (select count(*) from public.employee_roster_assignments)::int as assignments,(select count(*) from public.employee_site_cycles)::int as cycles`,seedCounts);
  assert.equal((await admin`select count(*)::int as total from public.locations where code like 'WP4-%'`)[0]?.total,6);
  assert.equal(seedCounts[0]?.cycles,1);
  const request = (role: UserRole | null, path: string, body: unknown) => app.request(path, { method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(role ? { Cookie: cookies.get(role)! } : {}) }, body: JSON.stringify(body) });
  const check = async (pending: Response | Promise<Response>, status: number) => {
    const response = await pending;
    assert.equal(response.status,status,`HTTP check ${checks} (${context}): expected ${status}, received ${response.status}`); checks++;
    assert.ok(!/password_?hash/i.test(await response.clone().text()), 'Response exposed a password hash');
    return response;
  };
  const invoke = async (role: UserRole, path: string, body: unknown, status=200) => {
    context = `${role} ${path} ${(body as {action?:string}).action ?? ''}`;
    return await (await check(request(role,path,body),status)).json() as Record<string, unknown>;
  };
  for (const [path,actions] of [['/employee-management',EMPLOYEE_ACTION_ROLES],['/roster-operations',ROSTER_ACTION_ROLES],
    ['/early-recall-workflow',RECALL_ACTION_ROLES]] as const) {
    for (const [action,roles] of Object.entries(actions)) {
      await check(request(null,path,{action}),401);
      for (const role of USER_ROLES) {
        const allowed = (roles as readonly UserRole[]).includes(role);
        const reads = ['master_data','list','queue','my_summary','os_ledger','os_adjustment_options'].includes(action);
        await check(request(role,path,{action}),!allowed ? 403 : reads ? 200 : 400);
      }
    }
  }
  await check(request(null,'/manpower-dashboard',{action:'snapshot'}),401);
  for (const role of USER_ROLES) await check(request(role,'/manpower-dashboard',{action:'snapshot',asOfDate:'2026-11-24'}),['HOD','HR','PM','SUPER_ADMIN'].includes(role)?200:403);
  await check(request('HR','/manpower-dashboard',{action:'snapshot'}),400);
  // Point of Hire is an aggregate-only dashboard API. The HOD filter cannot escape its department.
  await admin`update public.employees set point_of_hire='Surabaya' where id=${owner!.id}`;
  await admin`update public.employees set point_of_hire='Medan' where id=${other!.id}`;
  await admin`update public.employees set point_of_hire=null where id=${pic!.id}`;
  await admin`insert into public.employees(employee_code,employee_name,department,point_of_hire,is_active)
    values ('HIRE-INACTIVE','Inactive hire fixture','HRMD','Surabaya',false)`;
  await admin`insert into public.employees(employee_code,employee_name,department,point_of_hire,is_demo)
    values ('HIRE-DEMO','Demo hire fixture','HRMD','Surabaya',true)`;
  const hireRequest = (role: UserRole | null, department?: string) => app.request(
    `/point-of-hire${department ? `?department=${encodeURIComponent(department)}` : ''}`,
    { headers: role ? { Cookie: cookies.get(role)! } : {} },
  );
  await check(hireRequest(null), 401);
  for (const role of USER_ROLES) await check(hireRequest(role),
    ['HOD','HR','PM','GA','SUPER_ADMIN'].includes(role) ? 200 : 403);
  const hodHire = await (await check(hireRequest('HOD', 'Survey'), 200)).json() as { total: number; provinces: {name:string;count:number}[] };
  assert.equal(hodHire.total, 2);
  assert.equal(hodHire.provinces.find((item) => item.name === 'Sumatera Utara')?.count, 0);
  const hrHire = await (await check(hireRequest('HR'), 200)).json() as {total:number;provinces:{count:number}[];abroad:{count:number}[];unmapped:{count:number}[];missing:number};
  assert.equal(hrHire.total, 3);
  assert.equal(hrHire.provinces.reduce((sum, item) => sum + item.count, 0) + hrHire.abroad.reduce((sum, item) => sum + item.count, 0)
    + hrHire.unmapped.reduce((sum, item) => sum + item.count, 0) + hrHire.missing, hrHire.total);
  await admin`update public.users set department=null where id=${userIds.get('HOD')!}`;
  await check(hireRequest('HOD'), 403);
  await admin`update public.users set department='HRMD' where id=${userIds.get('HOD')!}`;
  await check(request(null,'/auth/change-password',{currentPassword:password,newPassword:'Changed123!'}),401);
  const site = (await admin`select id from public.locations where code='WP4-SITE'`)[0]!;
  const profile = { employeeName:'Onboarded Employee',employeeType:'EMPLOYEE',email:'onboarded@example.invalid',phone:'082398454988',
    department:'HRMD',jobTitle:'Engineer',joinDate:'2026-01-01',birthDate:'1995-08-17',rosterCode:'8:2',siteLocationId:site.id,plannedD1:'2026-10-01' };
  const operationKey = randomUUID();
  const [profileOnlyEmployee]=await admin`insert into public.employees(employee_code,employee_name,employee_type,email,phone,department,job_title,join_date)
    values ('8920001','Imported Profile','EMPLOYEE','profile-only@example.invalid','6281234567890','HRMD','Engineer','2026-01-01') returning id`;
  const [profileOnlyUser]=await admin`insert into public.users(username,email,role,employee_id,department,password_hash,is_active,must_change_password)
    values ('profile.only','profile-only@example.invalid','EMPLOYEE',${profileOnlyEmployee!.id},'HRMD',${await hash('8920001')},true,true) returning id,password_hash`;
  await admin`update public.employees set user_id=${profileOnlyUser!.id} where id=${profileOnlyEmployee!.id}`;
  await admin`insert into public.employee_roster_assignments(employee_id,roster_pattern_id,effective_from,source_type,source_reference)
    select ${profileOnlyEmployee!.id},id,'2026-01-01','INITIAL_IMPORT','PROFILE-ONLY-FIXTURE' from public.roster_patterns where code='8:2'`;
  const profileWithoutSchedule:Partial<typeof profile>={...profile,email:'profile-only@example.invalid',phone:'081234567890'};
  delete profileWithoutSchedule.rosterCode;delete profileWithoutSchedule.siteLocationId;delete profileWithoutSchedule.plannedD1;
  const initialAssignment=await admin`select * from public.employee_roster_assignments where employee_id=${profileOnlyEmployee!.id}`;
  for(const role of ['HR','SUPER_ADMIN'] as const) {
    const changed=await invoke(role,'/employee-management',{action:'update',...profileWithoutSchedule,employeeId:profileOnlyEmployee!.id,
      jobTitle:`Updated by ${role}`,operationKey:randomUUID()});
    assert.equal((changed.result as {site_cycle:unknown}).site_cycle,null);
    assert.deepEqual(await admin`select * from public.employee_roster_assignments where employee_id=${profileOnlyEmployee!.id}`,initialAssignment);
    assert.equal((await admin`select count(*)::int as n from public.employee_site_cycles where employee_id=${profileOnlyEmployee!.id}`)[0]!.n,0);
    assert.equal((await admin`select password_hash from public.users where id=${profileOnlyUser!.id}`)[0]!.password_hash,profileOnlyUser!.password_hash);
  }
  const incompleteUpdate={action:'update',...profileWithoutSchedule,employeeId:profileOnlyEmployee!.id,operationKey:randomUUID()};
  const clearBirth={...incompleteUpdate,birthDate:null,operationKey:randomUUID()};
  await invoke('HR','/employee-management',clearBirth);
  assert.equal((await admin`select birth_date::text as d from public.employees where id=${profileOnlyEmployee!.id}`)[0]!.d,null);
  const [birthAudit]=await admin`select before_data,after_data from public.admin_audit where entity='EMPLOYEE'
    and entity_id=${profileOnlyEmployee!.id} and after_data->>'operationKey'=${clearBirth.operationKey}`;
  assert.equal(birthAudit!.before_data.birth_date,'1995-08-17');
  assert.equal(birthAudit!.after_data.birth_date,null);
  await invoke('HR','/employee-management',clearBirth);
  assert.equal((await admin`select count(*)::int as n from public.admin_audit where entity='EMPLOYEE'
    and entity_id=${profileOnlyEmployee!.id} and after_data->>'operationKey'=${clearBirth.operationKey}`)[0]!.n,1);
  await invoke('SUPER_ADMIN','/employee-management',{...clearBirth,birthDate:'1996-02-29',operationKey:randomUUID()});
  const omittedBirth={...clearBirth,birthDate:undefined,operationKey:randomUUID()};
  await invoke('HR','/employee-management',omittedBirth);
  assert.equal((await admin`select birth_date::text as d from public.employees where id=${profileOnlyEmployee!.id}`)[0]!.d,'1996-02-29');
  for (const birthDate of ['','1996-02-30','invalid'])
    await invoke('HR','/employee-management',{...clearBirth,birthDate,operationKey:randomUUID()},400);
  const rollbackBirth={...clearBirth,employeeName:'DOB must roll back',operationKey:randomUUID()};
  await admin`revoke insert on public.admin_audit from trf_auth_runtime`;
  try { await invoke('HR','/employee-management',rollbackBirth,500); }
  finally { await admin`grant insert on public.admin_audit to trf_auth_runtime`; }
  assert.equal((await admin`select birth_date::text as d from public.employees where id=${profileOnlyEmployee!.id}`)[0]!.d,'1996-02-29');
  assert.notEqual((await admin`select employee_name from public.employees where id=${profileOnlyEmployee!.id}`)[0]!.employee_name,'DOB must roll back');
  assert.equal((await admin`select count(*)::int as n from public.employee_management_audit where operation_key=${rollbackBirth.operationKey}`)[0]!.n,0);
  assert.deepEqual(await admin`select * from public.employee_roster_assignments where employee_id=${profileOnlyEmployee!.id}`,initialAssignment);
  assert.equal((await admin`select password_hash from public.users where id=${profileOnlyUser!.id}`)[0]!.password_hash,profileOnlyUser!.password_hash);
  for(const partial of [{rosterCode:'8:2'},{siteLocationId:site.id},{plannedD1:'2026-10-01'}])
    await invoke('HR','/employee-management',{...incompleteUpdate,...partial},400);
  await invoke('EMPLOYEE','/employee-management',incompleteUpdate,403);
  await invoke('HR','/employee-management',{action:'create',...profileWithoutSchedule,employeeCode:'8920002',operationKey:randomUUID()},400);
  const collisionKey=randomUUID();
  await admin`insert into public.employee_management_audit(operation_key,action,employee_id,employee_code_snapshot,actor_user_id,after_data)
    values (${collisionKey},'CREATE',${profileOnlyEmployee!.id},'8920001',${userIds.get('HR')!},'{}'::jsonb)`;
  await invoke('HR','/employee-management',{...incompleteUpdate,employeeName:'Must roll back',operationKey:collisionKey},409);
  assert.notEqual((await admin`select employee_name from public.employees where id=${profileOnlyEmployee!.id}`)[0]!.employee_name,'Must roll back');
  const planned=await invoke('HR','/employee-management',{...incompleteUpdate,rosterCode:'8:2',siteLocationId:site.id,plannedD1:'2026-10-01'});
  assert.equal((planned.result as {site_cycle:{status:string}}).site_cycle.status,'PLANNED');
  const plannedCycleBefore=await admin`select * from public.employee_site_cycles where employee_id=${profileOnlyEmployee!.id}`;
  const plannedAssignmentBefore=await admin`select * from public.employee_roster_assignments where employee_id=${profileOnlyEmployee!.id}`;
  const replayKey=randomUUID();
  const profileEdit={...incompleteUpdate,jobTitle:'Profile after plan',operationKey:replayKey};
  await invoke('HR','/employee-management',profileEdit);
  await invoke('HR','/employee-management',profileEdit);
  assert.deepEqual(await admin`select * from public.employee_site_cycles where employee_id=${profileOnlyEmployee!.id}`,plannedCycleBefore);
  assert.deepEqual(await admin`select * from public.employee_roster_assignments where employee_id=${profileOnlyEmployee!.id}`,plannedAssignmentBefore);
  assert.equal((await admin`select count(*)::int as n from public.employee_management_audit where operation_key=${replayKey}`)[0]!.n,1);
  for (const role of ['HR', 'SUPER_ADMIN'] as const) {
    await invoke(role,'/employee-management',{action:'create',...profile,phone:'WA: 081200000001',employeeCode:'INVALID-PHONE',operationKey:randomUUID()},400);
  }
  await admin`insert into public.users(username,email,role,is_active) values ('1234567','numeric-legacy@example.invalid','GA',false)`;
  const onboard = await invoke('HR','/employee-management',{action:'create',...profile,employeeCode:'1234567',operationKey});
  const credentials = onboard.credentials as { username: string; temporaryPassword: string; shownOnce: boolean };
  assert.equal(credentials.shownOnce,true);
  assert.equal(credentials.username,'onboarded.employee');
  assert.equal((await admin`select username from public.users where email='numeric-legacy@example.invalid'`)[0]!.username,'1234567');
  // 2026-12-07: the first password is the employee ID; the birth date is optional and only stored.
  assert.equal(credentials.temporaryPassword,'1234567');
  const withoutBirthDate: Partial<typeof profile> = { ...profile }; delete withoutBirthDate.birthDate;
  const noBirth = await invoke('HR','/employee-management',{action:'create',...withoutBirthDate,email:'no-birth@example.invalid',employeeCode:'1111111',operationKey:randomUUID()});
  assert.equal((noBirth.credentials as typeof credentials).temporaryPassword,'1111111');
  assert.equal((noBirth.credentials as typeof credentials).username,'onboarded.employee.1111111');
  const nameCases = [
    ['8900001', "  Jos\u00e9 O'Neil  ", 'jose.o.neil'],
    ['8900002', '\u674e\u660e', 'employee.8900002'],
    ['8900003', 'A'.repeat(200), 'a'.repeat(100)],
  ] as const;
  for (const [employeeCode,employeeName,expectedUsername] of nameCases) {
    const created = await invoke('HR','/employee-management',{action:'create',...profile,
      employeeCode,employeeName,operationKey:randomUUID()});
    assert.equal((created.credentials as typeof credentials).username,expectedUsername);
    assert.equal((created.credentials as typeof credentials).temporaryPassword,employeeCode);
  }
  await admin`insert into public.users(username,email,role,is_active) values ('CASE.COLLISION','case-collision@example.invalid','EMPLOYEE',false)`;
  const caseCollision = await invoke('SUPER_ADMIN','/employee-management',{action:'create',...profile,
    employeeCode:'8900004',employeeName:'Case Collision',operationKey:randomUUID()});
  assert.equal((caseCollision.credentials as typeof credentials).username,'case.collision.8900004');
  const concurrent = await Promise.all(['8900005','8900006'].map(employeeCode => invoke('HR','/employee-management',{
    action:'create',...profile,employeeCode,employeeName:'Concurrent Employee',operationKey:randomUUID(),
  })));
  const concurrentNames = concurrent.map(r => (r.credentials as typeof credentials).username);
  assert.equal(new Set(concurrentNames).size,2);
  assert.ok(concurrentNames.includes('concurrent.employee'));
  for (const name of concurrentNames) assert.match(name,/^concurrent\.employee(?:\.890000[56])?$/);
  const result = onboard.result as { employee: { id: string }; user: { id: string; username: string }; site_cycle: { id: string } };
  await invoke('HR','/employee-management',{action:'update',...profile,phone:'WA: 081200000001',employeeId:result.employee.id,operationKey:randomUUID()},400);
  // #98: Users cannot bypass employee deactivation; canonical reactivation is required.
  const disabled = (await invoke('HR','/employee-management',{action:'create',...profile,
    employeeCode:'8888888',operationKey:randomUUID()})).result as typeof result;
  const disabledLogin = () => app.request('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({username:disabled.user.username,password:'8888888'})});
  const secondaryId='00000000-0000-4000-8000-000000000098';
  await admin`insert into public.users(id,username,email,role,employee_id,password_hash,is_active,must_change_password)
    select ${secondaryId},'legacy-secondary','secondary@example.invalid','EMPLOYEE',employee_id,password_hash,true,false
    from public.users where id=${disabled.user.id}`;
  const disabledCookie = (await check(disabledLogin(),200)).headers.get('Set-Cookie')!.split(';')[0]!;
  await invoke('HR','/employee-management',{action:'set_active',employeeId:disabled.employee.id,isActive:false,
    operationKey:randomUUID(),remarks:'Integrity regression'});
  const enableDisabled = () => app.request('/users/'+disabled.user.id+'/enable',{method:'POST',headers:{Origin:origin,Cookie:cookies.get('SUPER_ADMIN')!}});
  await check(enableDisabled(),409);
  assert.equal((await admin`select is_active from public.users where id=${disabled.user.id}`)[0]?.is_active,false);
  await check(disabledLogin(),401);
  await check(app.request('/auth/me',{headers:{Cookie:disabledCookie}}),401);
  // An inconsistent legacy account cannot authenticate or use a still-unrevoked session either.
  await admin`update public.users set is_active=true where id=${disabled.user.id}`;
  await admin`update public.app_sessions set revoked_at=null,revoke_reason=null where user_id=${disabled.user.id}`;
  await check(disabledLogin(),401);
  await check(app.request('/auth/me',{headers:{Cookie:disabledCookie}}),401);
  await check(app.request('/notifications',{headers:{Cookie:disabledCookie}}),401);
  await admin`update public.users set is_active=false where id=${disabled.user.id}`;
  await invoke('HR','/employee-management',{action:'set_active',employeeId:disabled.employee.id,isActive:true,
    operationKey:randomUUID(),remarks:'Canonical reactivation'});
  await check(disabledLogin(),200);
  assert.equal((await admin`select is_active from public.users where id=${secondaryId}`)[0]?.is_active,false,
    'Canonical reactivation enables the explicit primary account, not a secondary account with a smaller UUID');
  // #99: unlinked employees obey the same active-TRF blocker and atomic audit as onboarded employees.
  const unlinkedEmployee = async () => (await (await check(app.request('/employees',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookies.get('HR')!},body:JSON.stringify({
      employee_code:randomUUID(),employee_name:'Unlinked integrity fixture',department:'HRMD',section:'-',job_title:'-',phone:''})}),201)).json() as {id:string}).id;
  const submitFor = async (employeeId:string,draft=false) => app.request('/trfs',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json','If-Match':'"0"',Cookie:cookies.get('SUPER_ADMIN')!},
    body:JSON.stringify({employeeId,draft,travelPurpose:'TRAINING',purposeRemarks:'Integrity regression',travelArrangements:[],
      startDate:addDays(businessDate(),30),endDate:addDays(businessDate(),31)})});
  const unlinked = await unlinkedEmployee();
  const activeTrf = await (await check(submitFor(unlinked),201)).json() as {id:string};
  const deleteUnlinked = async (id:string,role:UserRole='HR') => app.request('/employees/'+id,{method:'DELETE',
    headers:{Origin:origin,Cookie:cookies.get(role)!}});
  const terminal = ['GA_PROCESSED','REJECTED','CANCELLED'];
  for (const status of TRF_STATUSES.filter(status=>!terminal.includes(status))) {
    await admin`update public.trfs set status=${status} where id=${activeTrf.id}`;
    for (const role of ['HR','SUPER_ADMIN'] as const) await check(deleteUnlinked(unlinked,role),409);
    assert.equal((await admin`select is_active from public.employees where id=${unlinked}`)[0]?.is_active,true);
    assert.equal((await admin`select count(*)::int as n from public.employee_management_audit where employee_id=${unlinked} and action='SET_ACTIVE'`)[0]?.n,0);
  }
  for (const status of terminal) {
    const id = await unlinkedEmployee();
    const trf = await (await check(submitFor(id),201)).json() as {id:string};
    await admin`update public.trfs set status=${status} where id=${trf.id}`;
    await check(deleteUnlinked(id),200);
    assert.equal((await admin`select is_active from public.employees where id=${id}`)[0]?.is_active,false);
    assert.equal((await admin`select count(*)::int as n from public.employee_management_audit where employee_id=${id} and action='SET_ACTIVE'`)[0]?.n,1);
    // #100: historical TRFs remain readable, but neither new submissions nor drafts are allowed.
    await check(app.request('/trfs/'+trf.id,{headers:{Cookie:cookies.get('SUPER_ADMIN')!}}),200);
    for (const draft of [false,true]) await check(submitFor(id,draft),400);
  }
  const waitForBlockedRequests = async (count:number) => {
    for (let attempt=0;attempt<250;attempt++) {
      const [waiting] = await observer`select count(*)::int as n from pg_stat_activity
        where datname=current_database() and usename='trf_wp4_test_runtime' and wait_event_type='Lock'`;
      if (Number(waiting?.n)>=count) return;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.fail('Expected API requests to wait on the controlled database locks');
  };
  // A renamed identifier must not authenticate after verification waits for an employee lock.
  const renameRace = (await invoke('HR','/employee-management',{action:'create',...profile,employeeCode:'8910001',
    employeeName:'Username Race',email:'username-race@example.invalid',operationKey:randomUUID()})).result as typeof result;
  let pendingOldLogin: Promise<Response> | undefined;
  await admin.begin(async tx => {
    await tx`select id from public.employees where id=${renameRace.employee.id} for update`;
    pendingOldLogin=Promise.resolve(app.request('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({username:renameRace.user.username,password:'8910001'})}));
    await waitForBlockedRequests(1);
    await tx`update public.users set username='username.race.changed' where id=${renameRace.user.id}`;
  });
  await check(pendingOldLogin!,401);
  assert.equal((await admin`select count(*)::int as n from public.app_sessions where user_id=${renameRace.user.id}`)[0]?.n,0);
  const renamedLogin = await check(app.request('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({username:'username.race.changed',password:'8910001'})}),200);
  assert.equal((await renamedLogin.json() as {user:{username:string}}).user.username,'username.race.changed');
  // Deactivation wins: a create already waiting for the employee row must see the committed inactive state.
  const deactivatedFirst = await unlinkedEmployee();
  let pendingCreate:Promise<Response> | undefined;
  await admin.begin(async tx=>{
    await tx`update public.employees set is_active=false where id=${deactivatedFirst}`;
    pendingCreate=submitFor(deactivatedFirst);
    await waitForBlockedRequests(1);
  });
  await check(pendingCreate!,400);
  assert.equal((await admin`select count(*)::int as n from public.trfs where employee_id=${deactivatedFirst}`)[0]?.n,0);
  // Creation wins: pause its history insert after it locks the employee, then queue deactivation.
  const createdFirst = await unlinkedEmployee();
  let pendingDelete:Promise<Response> | undefined;
  await admin.begin(async tx=>{
    await tx`lock table public.status_history in access exclusive mode`;
    pendingCreate=submitFor(createdFirst);
    await waitForBlockedRequests(1);
    pendingDelete=deleteUnlinked(createdFirst);
    await waitForBlockedRequests(2);
  });
  await check(pendingCreate!,201);
  await check(pendingDelete!,409);
  assert.equal((await admin`select is_active from public.employees where id=${createdFirst}`)[0]?.is_active,true);
  assert.equal((await admin`select birth_date::text as d from public.employees where id=${result.employee.id}`)[0]?.d,'1995-08-17');
  const [account] = await admin`select password_hash,must_change_password from public.users where id=${result.user.id}`;
  assert.ok(account?.must_change_password); assert.ok(account?.password_hash.startsWith('$argon2id$'));
  assert.ok(await verify(account!.password_hash,credentials.temporaryPassword));
  const adminOnboard = await invoke('SUPER_ADMIN','/employee-management',{action:'create',...profile,email:'admin-onboarded@example.invalid',employeeCode:'7654321',operationKey:randomUUID()});
  // 0015: onboarding accepts an email another employee already uses.
  await invoke('HR','/employee-management',{action:'create',...profile,employeeCode:'2222222',operationKey:randomUUID()});
  // #67: DELETE /employees/:id must deactivate the linked account and revoke its open sessions.
  const legacy = await invoke('HR','/employee-management',{action:'create',...profile,email:'legacy-delete@example.invalid',employeeCode:'3333333',operationKey:randomUUID()});
  const legacyIds = legacy.result as typeof result;
  const legacyLogin = await check(app.request('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({username:legacyIds.user.username,password:'3333333'})}),200);
  const legacyCookie = legacyLogin.headers.get('Set-Cookie')!.split(';')[0]!;
  await check(app.request('/auth/me',{headers:{Cookie:legacyCookie}}),200);
  const deleteEmployee = (role: UserRole, id: string) => app.request('/employees/'+id,{method:'DELETE',headers:{Origin:origin,Cookie:cookies.get(role)!}});
  await check(deleteEmployee('EMPLOYEE',legacyIds.employee.id),403);
  await check(deleteEmployee('HR',legacyIds.employee.id),200);
  const [afterDelete] = await admin`select e.is_active as employee_active,u.is_active as user_active,
    (select count(*) from public.app_sessions s where s.user_id=u.id and s.revoked_at is null)::int as open_sessions
    from public.employees e join public.users u on u.id=${legacyIds.user.id} where e.id=${legacyIds.employee.id}`;
  assert.deepEqual({...afterDelete},{employee_active:false,user_active:false,open_sessions:0});
  await check(app.request('/auth/me',{headers:{Cookie:legacyCookie}}),401);
  await check(app.request('/trfs',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','If-Match':'"0"',Cookie:legacyCookie},body:JSON.stringify({draft:true})}),401);
  await check(app.request('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({username:legacyIds.user.username,password:'3333333'})}),401);
  assert.equal((await admin`select count(*)::int as n from public.employee_management_audit where employee_id=${legacyIds.employee.id} and action='SET_ACTIVE'`)[0]?.n,1);
  // #66: onboarding -> initial Site In -> Site Out -> Leave Start -> Return, all through the API.
  const first = (await invoke('HR','/employee-management',{action:'create',...profile,email:'initial-site-in@example.invalid',employeeCode:'5555555',operationKey:randomUUID()})).result as typeof result;
  const cycleId = first.site_cycle.id;
  const readCycle = async () => (await admin`select status,actual_site_in::text as actual_site_in from public.employee_site_cycles where id=${cycleId}`)[0]!;
  assert.equal((await readCycle()).status,'PLANNED');
  assert.equal((await readCycle()).actual_site_in,null);
  await invoke('HR','/roster-operations',{action:'confirm_site_out',siteCycleId:cycleId,actualSiteOut:'2026-12-01',remarks:'Too early'},409);
  const queueToday = async () => ((await invoke('GA','/roster-operations',{action:'queue',asOfDate:'2026-12-02'})).items as {site_cycle_id:string;action_code:string}[]).filter((i) => i.site_cycle_id===cycleId);
  assert.deepEqual((await queueToday()).map((i) => i.action_code),['SITE_IN_CONFIRMATION_REQUIRED']);
  const siteIn = (role: UserRole, actualSiteIn: string, status: number, remarks = 'Arrived') => invoke(role,'/roster-operations',{action:'confirm_site_in',siteCycleId:cycleId,actualSiteIn,remarks},status);
  await siteIn('EMPLOYEE','2026-10-01',403);
  await siteIn('HOD','2026-10-01',403);
  const future = new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  await siteIn('GA',future,400);
  await siteIn('GA','2026-10-01',400,'  ');
  assert.equal((await readCycle()).status,'PLANNED');
  assert.equal((await admin`select count(*)::int as n from public.employee_site_cycle_history where site_cycle_id=${cycleId}`)[0]?.n,0);
  // Two simultaneous confirmations produce one movement.
  const both = await Promise.all([siteIn('GA','2026-10-01',200),siteIn('HR','2026-10-01',200)]);
  assert.equal(both.length,2);
  assert.deepEqual({...(await readCycle())},{status:'ON_SITE',actual_site_in:'2026-10-01'});
  assert.equal((await admin`select count(*)::int as n from public.employee_site_cycle_history where site_cycle_id=${cycleId} and event_type='ACTUAL_SITE_IN_CONFIRMED'`)[0]?.n,1);
  await siteIn('GA','2026-10-02',400);
  assert.deepEqual(await queueToday().then((items) => items.filter((i) => i.action_code==='SITE_IN_CONFIRMATION_REQUIRED')),[]);
  await invoke('GA','/roster-operations',{action:'confirm_site_out',siteCycleId:cycleId,actualSiteOut:'2026-12-01',remarks:'Site out'});
  await invoke('GA','/roster-operations',{action:'confirm_leave_start',siteCycleId:cycleId,actualLeaveStart:'2026-12-01',remarks:'Leave start'});
  await invoke('GA','/roster-operations',{action:'confirm_return',siteCycleId:cycleId,returnToSiteDate:'2026-12-02',remarks:'Return'});
  assert.equal((await admin`select count(*)::int as n from public.employee_site_cycle_history where site_cycle_id=${cycleId}`)[0]?.n >= 4,true);
  // #68: a CANCELLED TRF is terminal and must not block deactivation; a TRF still in progress must.
  const cancelledOnly = (await invoke('HR','/employee-management',{action:'create',...profile,email:'cancelled-only@example.invalid',employeeCode:'4444444',operationKey:randomUUID()})).result as typeof result;
  await admin`insert into public.trfs(employee_id,department,travel_purpose,status,start_date,end_date,purpose_remarks)
    values (${cancelledOnly.employee.id},'HRMD','TRAINING','CANCELLED','2026-12-01','2026-12-03','Test')`;
  const [liveTrf] = await admin`insert into public.trfs(employee_id,department,travel_purpose,status,start_date,end_date,purpose_remarks)
    values (${cancelledOnly.employee.id},'HRMD','TRAINING','PENDING_APPROVAL','2026-12-10','2026-12-12','Test') returning id`;
  await invoke('HR','/employee-management',{action:'set_active',employeeId:cancelledOnly.employee.id,isActive:false,operationKey:randomUUID(),remarks:'Blocked by live TRF'},409);
  assert.equal((await admin`select is_active from public.employees where id=${cancelledOnly.employee.id}`)[0]?.is_active,true);
  await admin`update public.trfs set status='CANCELLED' where id=${liveTrf!.id}`;
  await invoke('HR','/employee-management',{action:'set_active',employeeId:cancelledOnly.employee.id,isActive:false,operationKey:randomUUID(),remarks:'Only cancelled TRFs'});
  assert.deepEqual({...(await admin`select e.is_active as e,u.is_active as u from public.employees e join public.users u on u.id=${cancelledOnly.user.id} where e.id=${cancelledOnly.employee.id}`)[0]},{e:false,u:false});
  // Every account mapped to an employee must lose access, including promoted and secondary accounts.
  for (const mapping of ['promoted', 'multiple'] as const) {
    const employeeCode = mapping === 'promoted' ? '6666666' : '7777777';
    const mapped = (await invoke('HR','/employee-management',{action:'create',...profile,
      employeeCode,email:`${mapping}@example.invalid`,operationKey:randomUUID()})).result as typeof result;
    const login = await check(app.request('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({username:mapped.user.username,password:employeeCode})}),200);
    const mappedCookies = [login.headers.get('Set-Cookie')!.split(';')[0]!];
    // Existing mappings from before role-prerequisite validation must also be revoked.
    if (mapping === 'promoted') {
      await admin`update public.users set role='HOD',department='HRMD' where id=${mapped.user.id}`;
    } else {
      const secondaryUsername = 'secondary-'+randomUUID();
      await admin`insert into public.users(username,email,role,employee_id,password_hash,is_active,must_change_password)
        select ${secondaryUsername},'secondary@example.invalid','EMPLOYEE',employee_id,password_hash,true,false
        from public.users where id=${mapped.user.id}`;
      const secondaryLogin = await check(app.request('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
        body:JSON.stringify({username:secondaryUsername,password:employeeCode})}),200);
      mappedCookies.push(secondaryLogin.headers.get('Set-Cookie')!.split(';')[0]!);
    }
    for (const cookie of mappedCookies) await check(app.request('/auth/me',{headers:{Cookie:cookie}}),200);
    await check(deleteEmployee('HR',mapped.employee.id),200);
    assert.equal((await admin`select count(*)::int as n from public.users where employee_id=${mapped.employee.id} and is_active=true`)[0]?.n,0,
      `${mapping}: deactivation must disable every mapped account`);
    for (const cookie of mappedCookies) await check(app.request('/auth/me',{headers:{Cookie:cookie}}),401);
  }
  const adminEmployee = (adminOnboard.result as typeof result).employee.id;
  await invoke('HR','/employee-management',{action:'update',...profile,email:'admin-onboarded@example.invalid',employeeId:adminEmployee,operationKey:randomUUID()});
  for(const isActive of [false,true]) await invoke('SUPER_ADMIN','/employee-management',{action:'set_active',employeeId:adminEmployee,isActive,operationKey:randomUUID(),remarks:'Admin activation test'});
  await invoke('HR','/employee-management',{action:'create',...profile,employeeCode:'1234567',operationKey},409);
  await invoke('SUPER_ADMIN','/employee-management',{action:'update',...profile,employeeName:'Updated employee',employeeId:result.employee.id,operationKey:randomUUID()});
  const resetBody = { action:'reset_password',employeeId:result.employee.id,operationKey:randomUUID(),remarks:'Testing reset' };
  // Department transfer requires a decision for every linked role account, in one transaction.
  const transferred = (await invoke('HR','/employee-management',{action:'create',...profile,employeeCode:'7171717',operationKey:randomUUID()})).result as typeof result;
  await admin`insert into public.reference_master(category,code,name) values ('DEPARTMENT','TRANSFER','Transfer Dept')`;
  const transferAccounts: {userId:string;role:string;department:string;isActive:boolean;action:string;remarks:string}[] = [];
  for (const [role,action] of [['HOD','MOVE'],['GA','KEEP'],['ADMIN_DEPT','DEACTIVATE']] as const) {
    const [account] = await admin`insert into public.users(username,email,role,department,is_active,must_change_password)
      values (${`7171717.${role}`},'transfer@example.invalid',${role},'HRMD',true,false) returning id`;
    transferAccounts.push({userId:account!.id,role:role!,department:'HRMD',isActive:true,action:action!,remarks:'Official transfer decision'});
    await admin`insert into public.app_sessions(user_id,token_hash,expires_at) values
      (${account!.id},${createHash('sha256').update(randomBytes(32)).digest('hex')},now()+interval '30 minutes')`;
  }
  const transferBody = {action:'update',...profile,rosterCode:undefined,siteLocationId:undefined,plannedD1:undefined,
    department:'Transfer Dept',employeeId:transferred.employee.id,operationKey:randomUUID()};
  await invoke('HR','/employee-management',transferBody,400);
  await invoke('HR','/employee-management',{...transferBody,roleDecisions:transferAccounts.map(a=>({...a,remarks:''}))},400);
  await invoke('HR','/employee-management',{...transferBody,roleDecisions:transferAccounts.map(a=>({...a,department:'Stale department'}))},409);
  await invoke('HR','/employee-management',{...transferBody,roleDecisions:[transferAccounts[0],transferAccounts[0],transferAccounts[2]]},400);
  await check(app.request('/employees/'+transferred.employee.id,{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookies.get('HR')!},
    body:JSON.stringify({department:'Transfer Dept'})}),409);
  assert.equal((await admin`select department from public.employees where id=${transferred.employee.id}`)[0]?.department,'HRMD');
  await admin`revoke insert on public.admin_audit from trf_auth_runtime`;
  try {
    await invoke('HR','/employee-management',{...transferBody,roleDecisions:transferAccounts},500);
    assert.equal((await admin`select department from public.employees where id=${transferred.employee.id}`)[0]?.department,'HRMD','audit failure rolls back the profile transfer');
    for (const account of transferAccounts) {
      const [unchanged]=await admin`select department,is_active from public.users where id=${account.userId}`;
      assert.equal(unchanged?.department,'HRMD');assert.equal(unchanged?.is_active,true);
      assert.equal((await admin`select count(*)::int as n from public.app_sessions where user_id=${account.userId} and revoked_at is null`)[0]?.n,1);
    }
  } finally { await admin`grant insert on public.admin_audit to trf_auth_runtime`; }
  const transferredResult = await invoke('HR','/employee-management',{...transferBody,roleDecisions:transferAccounts});
  assert.ok(transferredResult.result);
  for (const account of transferAccounts) {
    const [changed] = await admin`select department,is_active from public.users where id=${account.userId}`;
    assert.equal(changed?.department,account.action==='MOVE'?'Transfer Dept':'HRMD');
    assert.equal(changed?.is_active,account.action!=='DEACTIVATE');
    assert.equal((await admin`select count(*)::int as n from public.app_sessions where user_id=${account.userId} and revoked_at is null`)[0]?.n,0,
      'scope change, keep decision and deactivation revoke old sessions');
    assert.equal((await admin`select count(*)::int as n from public.admin_audit where entity='USER' and entity_id=${account.userId}`)[0]?.n,1);
  }
  await invoke('HR','/employee-management',{...transferBody,roleDecisions:transferAccounts});
  assert.equal((await admin`select count(*)::int as n from public.admin_audit where entity='USER' and entity_id=${transferAccounts[0]!.userId}`)[0]?.n,1,'replay does not repeat decisions');
  const reset = await invoke('HR','/employee-management',resetBody);
  await invoke('HR','/employee-management',resetBody,409);
  const reset2 = await invoke('SUPER_ADMIN','/employee-management',{...resetBody,operationKey:randomUUID()});
  const firstPassword = (reset.credentials as typeof credentials).temporaryPassword;
  const nextPassword = (reset2.credentials as typeof credentials).temporaryPassword;
  assert.equal(firstPassword,'1234567'); assert.equal(nextPassword,'1234567');
  assert.ok(await verify((await admin`select password_hash from public.users where id=${result.user.id}`)[0]!.password_hash,nextPassword));
  const login = (username: string, secret: string) => app.request('/auth/login',{ method:'POST',headers:{ Origin:origin,'Content-Type':'application/json' },body:JSON.stringify({username,password:secret}) });
  const loggedIn = await check(login(credentials.username,nextPassword),200);
  const loginCookie = loggedIn.headers.get('Set-Cookie')!.split(';')[0]!;
  await check(app.request('/roster-operations',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:loginCookie},body:JSON.stringify({action:'my_summary'})}),403);
  // The temporary password is enforced by the session itself, not only by selected modules.
  await check(app.request('/trfs',{headers:{Cookie:loginCookie}}),403);
  await check(app.request('/auth/me',{headers:{Cookie:loginCookie}}),200);
  // Q3b: an unused temporary password expires after 7 days; an HR reset issues a fresh one.
  await admin`update public.users set temporary_password_set_at=now()-interval '8 days' where id=${result.user.id}`;
  const expired = await check(login(credentials.username,nextPassword),403);
  assert.match(((await expired.json()) as { message: string }).message, /tidak dipakai selama 7 hari/);
  // Q6b: with PHONE_VERIFICATION=required an employee confirms the WhatsApp number before anything else.
  await admin`update public.users set must_change_password=false where id=${result.user.id}`;
  process.env.PHONE_VERIFICATION = 'required';
  try {
    const otpLogin = await check(login(credentials.username,nextPassword),200);
    const otpUser = (await otpLogin.json() as { user: { phoneVerificationRequired: boolean; phoneToVerify?: string } }).user;
    assert.equal(otpUser.phoneVerificationRequired,true); assert.equal(otpUser.phoneToVerify,'6282****988');
    const otpCookie = otpLogin.headers.get('Set-Cookie')!.split(';')[0]!;
    const asOwner = (path: string, body?: unknown) => app.request(path,{ method: body === undefined ? 'GET' : 'POST',
      headers:{ Origin:origin,'Content-Type':'application/json',Cookie:otpCookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    await check(asOwner('/trfs'),403);
    await check(asOwner('/auth/phone-verification/send',{}),200);
    await check(asOwner('/auth/phone-verification/send',{}),429);
    const [sent] = await admin`select payload->>'code' as code,payload->>'verificationId' as verification_id,recipient_phone from public.notification_outbox
      where template_key='PHONE_VERIFICATION' order by created_at desc limit 1`;
    assert.match(String(sent?.code),/^\d{6}$/); assert.equal(sent?.recipient_phone,'6282398454988');
    const [stored] = await admin`select id,code_hash from public.phone_verification_codes where user_id=${result.user.id}`;
    assert.equal(sent?.verification_id, stored?.id, 'queued OTP references the persisted verification');
    assert.ok(!String(stored?.code_hash).includes(String(sent?.code)),'only a hash of the code is stored');
    await check(asOwner('/auth/phone-verification/confirm',{ code: sent!.code === '000000' ? '111111' : '000000' }),400);
    await check(asOwner('/auth/phone-verification/confirm',{ code: sent!.code }),200);
    await check(asOwner('/trfs'),200);
    // A changed number needs a new code; the confirmed one counts again once it is back.
    await invoke('HR','/employee-management',{action:'update',...profileWithoutSchedule,email:profile.email,phone:'081311112222',
      employeeId:result.employee.id,operationKey:randomUUID()});
    await check(asOwner('/trfs'),403);
    await invoke('HR','/employee-management',{action:'update',...profileWithoutSchedule,email:profile.email,phone:'082398454988',
      employeeId:result.employee.id,operationKey:randomUUID()});
    await check(asOwner('/trfs'),200);
  } finally {
    delete process.env.PHONE_VERIFICATION;
  }
  await invoke('HR','/employee-management',{...resetBody,operationKey:randomUUID()});
  await check(app.request('/auth/me',{headers:{Cookie:loginCookie}}),401);
  await invoke('HR','/employee-management',{action:'set_active',employeeId:result.employee.id,isActive:false,operationKey:randomUUID(),remarks:'Test deactivate'});
  await check(app.request('/auth/me',{headers:{Cookie:loginCookie}}),401);
  await invoke('HR','/employee-management',{action:'set_active',employeeId:result.employee.id,isActive:true,operationKey:randomUUID(),remarks:'Enable again'});
  assert.ok((await admin`select count(*)::int as total from public.employee_management_audit where employee_id=${result.employee.id}`)[0]!.total>=6);
  // D17/D20: approver logins <id>.<role> share the employee's lifecycle, OTP and reset; the WhatsApp
  // number is confirmed before the first password (the employee ID) can be replaced.
  const approver = (await invoke('HR','/employee-management',{action:'create',...profile,phone:'081234500077',
    email:'approver@example.invalid',employeeCode:'9090909',operationKey:randomUUID()})).result as typeof result;
  const [approverUser] = await admin`insert into public.users(username,email,role,department,password_hash,must_change_password,is_active)
    values ('9090909.hod','approver@example.invalid','HOD','HRMD',${await hash('9090909')},true,true) returning id`;
  const send = (cookie: string, path: string, body?: unknown) => app.request(path,{ method: body === undefined ? 'GET' : 'POST',
    headers:{ Origin:origin,'Content-Type':'application/json',Cookie:cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  process.env.PHONE_VERIFICATION = 'required';
  try {
    // New edits reject invalid numbers; pre-existing invalid data still cannot bypass OTP.
    const setPhone = (phone: string, status = 200) => check(app.request('/employees/'+approver.employee.id,{method:'PUT',
      headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookies.get('HR')!},body:JSON.stringify({phone})}),status);
    for (const phone of ['','12']) {
      await setPhone(phone, phone ? 400 : 200);
      if (phone) await admin`update public.employees set phone=${phone} where id=${approver.employee.id}`;
      for (const username of [approver.user.username,'9090909.hod']) {
        const missing = await check(login(username,'9090909'),200);
        const user = (await missing.json() as { user: { phoneVerificationRequired: boolean; phoneMissing?: boolean } }).user;
        assert.deepEqual([user.phoneVerificationRequired,user.phoneMissing],[true,true],`${username} with phone "${phone}"`);
        const blocked = await check(send(missing.headers.get('Set-Cookie')!.split(';')[0]!,'/auth/change-password',
          {currentPassword:'9090909',newPassword:'Takeover123'}),403);
        assert.equal(((await blocked.json()) as { code?: string }).code,'PHONE_MISSING');
      }
    }
    await setPhone('081234500077');
    const approverLogin = await check(login('9090909.hod','9090909'),200);
    const approverSession = (await approverLogin.json() as { user: { phoneVerificationRequired: boolean; phoneToVerify?: string } }).user;
    assert.equal(approverSession.phoneVerificationRequired,true,'approver logins need the OTP too');
    assert.equal(approverSession.phoneToVerify,'6281****077');
    const approverCookie = approverLogin.headers.get('Set-Cookie')!.split(';')[0]!;
    const takeover = await check(send(approverCookie,'/auth/change-password',{currentPassword:'9090909',newPassword:'Takeover123'}),403);
    assert.equal(((await takeover.json()) as { code?: string }).code,'PHONE_UNVERIFIED');
    await check(send(approverCookie,'/auth/phone-verification/send',{}),200);
    const [otp] = await admin`select payload->>'code' as code,recipient_phone from public.notification_outbox
      where template_key='PHONE_VERIFICATION' order by created_at desc limit 1`;
    assert.equal(otp?.recipient_phone,'6281234500077');
    await check(send(approverCookie,'/auth/phone-verification/confirm',{ code: otp!.code }),200);
    await check(send(approverCookie,'/trfs'),403); // the temporary password still has to be changed
    await check(send(approverCookie,'/auth/change-password',{currentPassword:'9090909',newPassword:'Approver123'}),200);
    // A code confirmed through the approver login does not unlock the other login's temporary
    // password: whoever knows the employee ID could otherwise take it over without the phone.
    const travelLogin = await check(login(approver.user.username,'9090909'),200);
    assert.equal((await travelLogin.json() as { user: { phoneVerificationRequired: boolean } }).user.phoneVerificationRequired,true);
    const travelCookie = travelLogin.headers.get('Set-Cookie')!.split(';')[0]!;
    const travelTakeover = await check(send(travelCookie,'/auth/change-password',{currentPassword:'9090909',newPassword:'Takeover123'}),403);
    assert.equal(((await travelTakeover.json()) as { code?: string }).code,'PHONE_UNVERIFIED');
    await check(send(travelCookie,'/auth/phone-verification/send',{}),200);
    const [travelOtp] = await admin`select payload->>'code' as code from public.notification_outbox
      where template_key='PHONE_VERIFICATION' order by created_at desc limit 1`;
    await check(send(travelCookie,'/auth/phone-verification/confirm',{ code: travelOtp!.code }),200);
    await check(send(travelCookie,'/auth/change-password',{currentPassword:'9090909',newPassword:'Traveller123'}),200);
    // Once the password is the owner's own, the confirmed number is enough for every login.
    await check(app.request('/users/'+approverUser!.id,{method:'PUT',headers:{Origin:origin,
      'Content-Type':'application/json',Cookie:cookies.get('SUPER_ADMIN')!},body:JSON.stringify({username:'named.approver'})}),200);
    const changedLogin = await check(login('named.approver','Approver123'),200);
    assert.equal((await changedLogin.json() as { user: { phoneVerificationRequired: boolean } }).user.phoneVerificationRequired,false);
    await admin`update public.employees set phone='081234500088' where id=${approver.employee.id}`;
    await check(send(changedLogin.headers.get('Set-Cookie')!.split(';')[0]!,'/trfs'),403);
    await admin`update public.employees set phone='081234500077' where id=${approver.employee.id}`;
    // An HR reset issues the employee ID again, so the next temporary password needs a new code.
    await invoke('HR','/employee-management',{action:'reset_password',employeeId:approver.employee.id,operationKey:randomUUID(),remarks:'Reset before OTP'});
    const afterReset = await check(login('named.approver','9090909'),200);
    assert.equal((await afterReset.json() as { user: { phoneVerificationRequired: boolean } }).user.phoneVerificationRequired,true);
  } finally {
    delete process.env.PHONE_VERIFICATION;
  }
  await invoke('HR','/employee-management',{action:'reset_password',employeeId:approver.employee.id,operationKey:randomUUID(),remarks:'Reset approver'});
  const [approverReset] = await admin`select password_hash,must_change_password from public.users where id=${approverUser!.id}`;
  assert.equal(approverReset?.must_change_password,true);
  assert.ok(await verify(approverReset!.password_hash,'9090909'),'an HR reset also resets the approver login');
  const approverCookie2 = (await check(login('named.approver','9090909'),200)).headers.get('Set-Cookie')!.split(';')[0]!;
  await invoke('HR','/employee-management',{action:'set_active',employeeId:approver.employee.id,isActive:false,operationKey:randomUUID(),remarks:'Approver leaves'});
  assert.equal((await admin`select is_active from public.users where id=${approverUser!.id}`)[0]?.is_active,false);
  await check(app.request('/auth/me',{headers:{Cookie:approverCookie2}}),401);
  await check(login('named.approver','9090909'),401);
  // Even if the approver login were left active, the inactive employee blocks it.
  await admin`update public.users set is_active=true where id=${approverUser!.id}`;
  await check(login('named.approver','9090909'),401);
  await admin`update public.users set is_active=false where id=${approverUser!.id}`;
  const recallInput = { employeeId:owner!.id, approvedLeaveStart:'2026-11-01', approvedLeaveEnd:'2026-11-14',proposedReturnDate:'2026-11-07',reason:'Operational need' };
  const createRecall = async (role: UserRole='HOD', employeeId=owner!.id) => {
    // Preserve the legacy one-active-recall-per-employee constraint between independent cases.
    await admin`update public.early_recall_requests set status='CANCELLED',cancelled_by_user_id=${userIds.get('SUPER_ADMIN')!},
      cancelled_at=now(),cancellation_reason='Fixture complete' where employee_id=${employeeId}
      and status not in ('OS_GENERATED','REJECTED','CANCELLED','RETURNED_TO_SITE')`;
    // A converted leave period cannot be recalled again (#13); move earlier fixtures out of the shared period.
    await admin`update public.early_recall_requests set approved_leave_start=approved_leave_start-1000,
      approved_leave_end=approved_leave_end-1000,proposed_return_date=proposed_return_date-1000,
      actual_return_date=actual_return_date-1000 where employee_id=${employeeId} and status='OS_GENERATED'`;
    const response = await invoke(role,'/early-recall-workflow',{action:'create',...recallInput,employeeId});
    return response.item as { id: string; status: string; linked_trf: { id: string } | null; os_generated_days: number };
  };
  const recallAction = async (id: string, action: string, role: UserRole, more: Record<string,unknown>={},status=200) => {
    const response = await invoke(role,'/early-recall-workflow',{action,earlyRecallId:id,remarks:'Integration test',...more},status);
    return response.item as Awaited<ReturnType<typeof createRecall>>;
  };
  const prepareRecall = async (status: string) => {
    let item = await createRecall();
    if (status==='DRAFT') return item;
    item=await recallAction(item.id,'submit','HOD');
    if(status==='PENDING_HR_VALIDATION') return item;
    item=await recallAction(item.id,'hr_validate','HR');
    if(status==='PENDING_PM_APPROVAL') return item;
    item=await recallAction(item.id,'pm_approve','PM');
    if(status==='PM_APPROVED') return item;
    item=await recallAction(item.id,'ga_start','GA');
    await admin`update public.trfs set status='GA_PROCESSED' where id=${item.linked_trf!.id}`;
    if(status==='GA_PROCESSING') return item;
    item=await recallAction(item.id,'travel_booked','GA');
    if (status==='RETURNED_TO_SITE') {
      // Reproduce a legacy confirmation awaiting OS recovery, without generating the ledger yet.
      await admin`update public.early_recall_requests set status='RETURNED_TO_SITE',actual_return_date=${recallInput.proposedReturnDate},
        actual_return_confirmed_by_user_id=${userIds.get('GA')!},actual_return_confirmed_at=now() where id=${item.id}`;
      item.status='RETURNED_TO_SITE';
    }
    return item;
  };
  const reviewStages = {
    hr_validate: ['PENDING_HR_VALIDATION','hr_validate_early_recall_request'],
    pm_approve: ['PENDING_PM_APPROVAL','pm_approve_early_recall_request'],
    ga_start: ['PM_APPROVED','start_early_recall_ga_processing'],
    travel_booked: ['GA_PROCESSING','mark_early_recall_travel_booked'],
    confirm_return: ['TRAVEL_BOOKED','confirm_early_recall_actual_return'],
  } as const;
  const [inactivePic] = await admin`insert into public.employees(employee_code,employee_name,department,is_active)
    values ('WP4-INACTIVE-PIC','Inactive PIC Fixture','Approver Fixtures',false) returning id`;
  const businessState = async () => (await admin`select jsonb_build_object(
    'recalls',(select jsonb_agg(r order by r.id) from public.early_recall_requests r),
    'trfs',(select jsonb_agg(t order by t.id) from public.trfs t),
    'history',(select jsonb_agg(h order by h.id) from public.early_recall_status_history h),
    'outbox',(select jsonb_agg(n order by n.id) from public.notification_outbox n),
    'os',(select jsonb_agg(l order by l.id) from public.employee_os_ledger l),
    'cycles',(select jsonb_agg(c order by c.id) from public.employee_site_cycles c)) as state`)[0]!.state;
  for (const action of Object.keys(reviewStages) as (keyof typeof reviewStages)[]) {
    const [stage,routine] = reviewStages[action];
    for (const currentStage of action==='confirm_return' ? [stage,'RETURNED_TO_SITE'] : [stage]) {
      for (const role of RECALL_ACTION_ROLES[action]) {
        const item = await prepareRecall(currentStage);
        const actorId = userIds.get(role)!;
        const [previous] = await admin`select account_employee_id from public.users where id=${actorId}`;
        const before = await businessState();
        try {
          for (const mapping of ['unmapped','inactive'] as const) {
            await admin`update public.users set account_employee_id=${mapping==='inactive' ? inactivePic!.id : null} where id=${actorId}`;
            const params = [actorId,item.id,...(action==='confirm_return' ? [recallInput.proposedReturnDate] : [])];
            const dateArg = action==='confirm_return' ? ',$3::date' : '';
            await assert.rejects(runtime!.unsafe(`select * from public.${routine}($1::uuid,$2::uuid${dateArg})`,params),
              (error: unknown) => error instanceof Error && 'code' in error && error.code==='42501'
                && /PIC akun role/.test(error.message), `${action}/${currentStage}/${role}/${mapping}: database review guard`);
            assert.deepEqual(await businessState(),before,`${action}/${role}/${mapping}: SQL rollback`);
            const denied = await check(request(role,'/early-recall-workflow',{action,earlyRecallId:item.id,
              ...(action==='confirm_return' ? {actualReturnDate:recallInput.proposedReturnDate} : {})}),mapping==='inactive' ? 401 : 403);
            if (mapping!=='inactive') assert.match((await denied.json() as {message:string}).message,/PIC akun role/);
            assert.deepEqual(await businessState(),before,`${action}/${role}/${mapping}: API rollback`);
          }
        } finally { await admin`update public.users set account_employee_id=${previous!.account_employee_id} where id=${actorId}`; }
        if (currentStage==='RETURNED_TO_SITE') {
          const call = () => runtime!.unsafe(`select * from public.${routine}($1::uuid,$2::uuid,$3::date)`,
            [actorId,item.id,recallInput.proposedReturnDate]);
          assert.equal((await call())[0]!.already_generated,false,'independent PIC can recover pending OS');
          const recovered = await businessState();
          assert.equal((await call())[0]!.already_generated,true,'OS recovery remains idempotent');
          assert.deepEqual(await businessState(),recovered,'SQL recovery retry creates no duplicate ledger/history');
        }
        const selfItem=await prepareRecall(currentStage);
        const [selfPrevious]=await admin`select account_employee_id from users where id=${actorId}`;
        await admin`update users set account_employee_id=${owner!.id} where id=${actorId}`;
        try {
          const params=[actorId,selfItem.id,...(action==='confirm_return'?[recallInput.proposedReturnDate]:[])];
          const dateArg=action==='confirm_return'?',$3::date':'';
          const rollback=new Error('rollback successful self-processing probe');
          const selfBefore=await businessState();
          await assert.rejects(runtime!.begin(async tx=>{
            await tx.unsafe(`select * from public.${routine}($1::uuid,$2::uuid${dateArg})`,params);
            const [history]=await tx`select metadata from early_recall_status_history where early_recall_id=${selfItem.id}
              and changed_by_user_id=${actorId} order by created_at desc,id desc limit 1`;
            assert.equal(history!.metadata.reviewContext.selfProcessing,true);
            assert.equal(history!.metadata.reviewContext.actorRole,role);
            throw rollback;
          }),error=>error===rollback);
          assert.deepEqual(await businessState(),selfBefore,'SQL self-processing probe rolls back all effects');
          await recallAction(selfItem.id,action,role,action==='confirm_return'?{actualReturnDate:recallInput.proposedReturnDate}:{});
          const [history]=await admin`select metadata from early_recall_status_history where early_recall_id=${selfItem.id}
            and changed_by_user_id=${actorId} order by created_at desc,id desc limit 1`;
          assert.equal(history!.metadata.reviewContext.selfProcessing,true);
          assert.equal(history!.metadata.reviewContext.actorUserId,actorId);
          assert.equal(history!.metadata.reviewContext.actorEmployeeId,owner!.id);
          if(action==='confirm_return'){
            const completed=await businessState();
            assert.equal((await runtime!.unsafe(`select * from public.${routine}($1::uuid,$2::uuid,$3::date)`,params))[0]!.already_generated,true);
            assert.deepEqual(await businessState(),completed,'Self-processing retry creates no duplicate audit or OS');
          }
        } finally {await admin`update users set account_employee_id=${selfPrevious!.account_employee_id} where id=${actorId}`;}
      }
    }
  }
  // The linked request is created by the real recall workflow, not inserted as a TRF fixture.
  const editableRecall = await prepareRecall('PM_APPROVED');
  const linkedTrfId = editableRecall.linked_trf!.id;
  const linkedVersionBefore = (await admin`select version from public.trfs where id=${linkedTrfId}`)[0]!.version;
  const linkedRequest = (role: UserRole, action: string, version: number, body: unknown) => app.request(`/trfs/${linkedTrfId}/${action}`, {
    method:'POST', headers:{ Origin:origin,'Content-Type':'application/json',Cookie:cookies.get(role)!,'If-Match':`"${version}"` },
    body:JSON.stringify(body),
  });
  const [linkedCountsBefore] = await admin`select
    (select count(*)::int from public.status_history where trf_id=${linkedTrfId}) as history,
    (select count(*)::int from public.notification_outbox where trf_id=${linkedTrfId}) as outbox`;
  await check(linkedRequest('GA','revise',linkedVersionBefore,{remarks:'Change linked trip'}),409);
  await check(linkedRequest('GA','reject',linkedVersionBefore,{remarks:'Reject linked trip'}),409);
  await check(linkedRequest('EMPLOYEE','cancel',linkedVersionBefore,{remarks:'Cancel linked trip'}),409);
  assert.equal((await admin`select status from public.early_recall_requests where id=${editableRecall.id}`)[0]?.status,'PM_APPROVED');
  assert.equal((await admin`select status from public.trfs where id=${linkedTrfId}`)[0]?.status,'PM_APPROVED');
  const [linkedCountsAfter] = await admin`select
    (select count(*)::int from public.status_history where trf_id=${linkedTrfId}) as history,
    (select count(*)::int from public.notification_outbox where trf_id=${linkedTrfId}) as outbox`;
  assert.deepEqual({ ...linkedCountsAfter }, { ...linkedCountsBefore });
  // Keep the purpose regression independent of the H-14 submission-date regression (#72).
  await admin`update public.trfs set late_submission_reason='Integration fixture' where id=${linkedTrfId}`;
  const linkedBefore = (await admin`select version,purpose_entries from public.trfs where id=${linkedTrfId}`)[0]!;
  const linkedVersion = Number(linkedBefore.version);
  const linkedEntries = linkedBefore.purpose_entries as {id:string;travelPurpose:string;startDate:string;endDate:string;purposeRemarks:string}[];
  const linkedEdit = { updates: {
    purposeEntries: linkedEntries.map((entry) => ({ ...entry, purposeRemarks: 'GA itinerary note' })),
    accommodations: [{ hotelName: 'Dummy hotel', checkInDate: recallInput.proposedReturnDate,
      checkOutDate: recallInput.proposedReturnDate, remarks: 'Integration fixture' }],
    travelArrangements: [{ travelType: 'TRAVEL_IN', arrangementType: 'BY_SITE_SERVICE', transportation: 'CAR',
      travelDate: recallInput.proposedReturnDate, fromLocation: 'Camp', toLocation: 'Site', specialArrangement: false }],
  }, note: 'GA updated linked TRF' };
  const editLinked = (role: UserRole, version: number, body: unknown) => app.request(`/trfs/${linkedTrfId}/edit-approve`, {
    method: 'POST', headers: { Origin:origin, 'Content-Type':'application/json', Cookie:cookies.get(role)!, 'If-Match':`"${version}"` },
    body: JSON.stringify(body),
  });
  await check(editLinked('EMPLOYEE', linkedVersion, linkedEdit),403);
  await check(editLinked('GA', linkedVersion-1, linkedEdit),409);
  await check(editLinked('GA', linkedVersion, { ...linkedEdit, updates: { ...linkedEdit.updates,
    purposeEntries: linkedEntries.map((entry) => ({ ...entry, travelPurpose:'TRAINING' })) } }),400);
  await check(editLinked('GA', linkedVersion, linkedEdit),200);
  const unlinkedTrfId = randomUUID();
  await admin`insert into public.trfs(id,trf_number,employee_id,department,travel_purpose,start_date,end_date,purpose_remarks,
    purpose_entries,late_submission_reason,status) values (${unlinkedTrfId},${'WP4-' + unlinkedTrfId},${owner!.id},'HRMD',
    'EARLY_RECALL',${addDays(businessDate(),30)},${addDays(businessDate(),30)},'Unlinked fixture',
    ${JSON.stringify([{ id:'unlinked',travelPurpose:'EARLY_RECALL',startDate:addDays(businessDate(),30),
      endDate:addDays(businessDate(),30),purposeRemarks:'Unlinked fixture' }])}::jsonb,'Integration fixture','PM_APPROVED')`;
  const unlinkedVersion = (await admin`select version from public.trfs where id=${unlinkedTrfId}`)[0]!.version;
  await check(app.request(`/trfs/${unlinkedTrfId}/edit-approve`, { method:'POST', headers: { Origin:origin,
    'Content-Type':'application/json',Cookie:cookies.get('GA')!, 'If-Match':`"${unlinkedVersion}"` },
    body:JSON.stringify({ updates:{ purposeRemarks:'No linked recall' },note:'Reject' }) }),400);
  const [linkedAfter] = await admin`select status,travel_purpose,purpose_entries,accommodations,travel_arrangements,version
    from public.trfs where id=${linkedTrfId}`;
  assert.equal(linkedAfter?.status,'PM_APPROVED');
  assert.equal(linkedAfter?.travel_purpose,'EARLY_RECALL');
  assert.equal(linkedAfter?.purpose_entries[0].purposeRemarks,'GA itinerary note');
  assert.equal(linkedAfter?.accommodations[0].hotelName,'Dummy hotel');
  assert.equal(linkedAfter?.travel_arrangements[0].transportation,'CAR');
  assert.equal((await admin`select linked_trf_id from public.early_recall_requests where id=${editableRecall.id}`)[0]?.linked_trf_id,linkedTrfId);
  await check(app.request('/trfs', { method:'POST', headers: { Origin:origin, 'Content-Type':'application/json',
    Cookie:cookies.get('EMPLOYEE')!, 'If-Match':'"0"' }, body: JSON.stringify({ employeeId:owner!.id,
    travelPurpose:'EARLY_RECALL', startDate:addDays(businessDate(),30), endDate:addDays(businessDate(),30),
    purposeRemarks:'Injected purpose', travelArrangements:[] }) }),400);
  await recallAction(editableRecall.id,'ga_start','GA');
  await admin`update public.trfs set ga_documents=${JSON.stringify({flightTicket:{name:'ticket.pdf',
    url:`/api/trf-documents/${linkedTrfId}/flightTicket`,path:`${linkedTrfId}/fixture.pdf`}})}::jsonb where id=${linkedTrfId}`;
  const [readyToProcess] = await admin`select version from public.trfs where id=${linkedTrfId}`;
  await check(app.request(`/trfs/${linkedTrfId}/process`, { method:'POST', headers: { Origin:origin,
    'Content-Type':'application/json', Cookie:cookies.get('GA')!, 'If-Match':`"${readyToProcess!.version}"` },
    body: JSON.stringify({ remarks:'GA processing done' }) }),200);
  await recallAction(editableRecall.id,'travel_booked','GA');
  await recallAction(editableRecall.id,'confirm_return','HR',{actualReturnDate:recallInput.proposedReturnDate});
  // Existing broken linked revisions have a supported recovery path through PM cancellation.
  const legacyRevision = await prepareRecall('PM_APPROVED');
  await admin`update public.trfs set status='NEEDS_REVISION' where id=${legacyRevision.linked_trf!.id}`;
  const legacyVersion = (await admin`select version from public.trfs where id=${legacyRevision.linked_trf!.id}`)[0]!.version;
  await check(app.request(`/trfs/${legacyRevision.linked_trf!.id}/resubmit`, { method:'POST', headers:{
    Origin:origin,'Content-Type':'application/json',Cookie:cookies.get('EMPLOYEE')!,'If-Match':`"${legacyVersion}"` },
    body:JSON.stringify({}) }),409);
  await recallAction(legacyRevision.id,'cancel','PM',{cancellationReason:'Restart linked travel'});
  assert.equal((await admin`select status from public.early_recall_requests where id=${legacyRevision.id}`)[0]?.status,'CANCELLED');
  assert.equal((await admin`select status from public.trfs where id=${legacyRevision.linked_trf!.id}`)[0]?.status,'REJECTED');

  // Hold the real OS conversion open while another connection tries to create the same leave period.
  const converting = await prepareRecall('TRAVEL_BOOKED');
  let pendingOverlap: Response | Promise<Response> | undefined;
  await admin.begin(async (tx) => {
    const [generated] = await tx`select * from public.confirm_early_recall_actual_return(
      ${userIds.get('HR')!}::uuid,${converting.id}::uuid,${recallInput.proposedReturnDate}::date,'Concurrent conversion')`;
    assert.equal(generated?.os_generated_days, 8);
    pendingOverlap = request('HOD','/early-recall-workflow',{action:'create',...recallInput});
    await waitForBlockedRequests(1);
  });
  const refusedOverlap = await check(pendingOverlap!,400);
  assert.match((await refusedOverlap.json() as {message:string}).message,/sudah pernah dikonversi menjadi OS/);
  const [converted] = await admin`select count(*)::int as buckets,coalesce(sum(original_days),0)::int as days
    from public.employee_os_ledger where early_recall_id=${converting.id}`;
  assert.deepEqual({ ...converted }, { buckets: 1, days: 8 });
  assert.equal((await admin`select count(*)::int as n from public.early_recall_requests
    where employee_id=${owner!.id} and status='DRAFT' and approved_leave_start=${recallInput.approvedLeaveStart}`)[0]?.n,0);

  // A pre-existing duplicate draft from an older race still cannot mint a second ledger bucket.
  const [legacyDuplicate] = await admin`insert into public.early_recall_requests(
    employee_id,department,requested_by_user_id,request_source_role,approved_leave_start,
    approved_leave_end,proposed_return_date,actual_return_date,reason,status,
    hr_validated_by_user_id,hr_validated_at,pm_approved_by_user_id,pm_approved_at,
    actual_return_confirmed_by_user_id,actual_return_confirmed_at)
    values (${owner!.id},'HRMD',${userIds.get('HOD')!},'HOD',${recallInput.approvedLeaveStart},
      ${recallInput.approvedLeaveEnd},${recallInput.proposedReturnDate},${recallInput.proposedReturnDate},
      'Legacy duplicate','RETURNED_TO_SITE',${userIds.get('HR')!},now(),${userIds.get('PM')!},now(),
      ${userIds.get('HR')!},now()) returning id`;
  await assert.rejects(admin`select * from public.generate_early_recall_os(${legacyDuplicate!.id}::uuid)`,
    /sudah pernah dikonversi menjadi OS/);
  assert.equal((await admin`select count(*)::int as n from public.employee_os_ledger
    where early_recall_id=${legacyDuplicate!.id}`)[0]?.n,0);
  assert.equal((await admin`select status from public.early_recall_requests where id=${legacyDuplicate!.id}`)[0]?.status,'RETURNED_TO_SITE');
  await admin`update public.early_recall_requests set status='CANCELLED' where id=${legacyDuplicate!.id}`;

  const simultaneous = await prepareRecall('TRAVEL_BOOKED');
  const bothReturns = await Promise.all([
    request('HR','/early-recall-workflow',{action:'confirm_return',earlyRecallId:simultaneous.id,
      actualReturnDate:recallInput.proposedReturnDate,remarks:'First confirmation'}),
    request('GA','/early-recall-workflow',{action:'confirm_return',earlyRecallId:simultaneous.id,
      actualReturnDate:recallInput.proposedReturnDate,remarks:'Second confirmation'}),
  ]);
  assert.ok(bothReturns.every((response) => [200,409].includes(response.status))
    && bothReturns.some((response) => response.status === 200), 'concurrent confirmations return success or a stale-state conflict');
  checks += 2;
  await check(request('HR','/early-recall-workflow',{action:'confirm_return',earlyRecallId:simultaneous.id,
    actualReturnDate:recallInput.proposedReturnDate,remarks:'Idempotent retry'}),200);
  assert.equal((await admin`select count(*)::int as n from public.employee_os_ledger
    where early_recall_id=${simultaneous.id}`)[0]?.n,1);
  // Execute every allowed mutation role on a suitable real workflow fixture.
  const stages: Record<string,string> = { update:'DRAFT',submit:'DRAFT',hr_validate:'PENDING_HR_VALIDATION',return_revision:'PENDING_HR_VALIDATION',
    pm_approve:'PENDING_PM_APPROVAL',ga_start:'PM_APPROVED',travel_booked:'GA_PROCESSING',acknowledge:'PM_APPROVED',
    confirm_return:'TRAVEL_BOOKED',reject:'PENDING_HR_VALIDATION',cancel:'DRAFT' };
  for(const [action,roles] of Object.entries(RECALL_ACTION_ROLES)) {
    if(['list','detail','create'].includes(action)) continue;
    for(const role of roles) {
      const stage = ['reject','return_revision'].includes(action) && role==='PM' ? 'PENDING_PM_APPROVAL' : stages[action]!;
      const item = await prepareRecall(stage);
      const more = action==='update'?recallInput:action==='confirm_return'?{actualReturnDate:'2026-11-07'}:
        action==='return_revision'?{revisionReason:'Please revise'}:action==='reject'?{rejectionReason:'Rejected for test'}:
        action==='cancel'?{cancellationReason:'Cancelled for test'}:{};
      const [before] = await admin`select (select count(*) from public.early_recall_status_history where early_recall_id=${item.id})::int as history,
        (select count(*) from public.notification_outbox where early_recall_id=${item.id})::int as outbox`;
      const changed = await recallAction(item.id,action,role,more);
      const [after] = await admin`select (select count(*) from public.early_recall_status_history where early_recall_id=${item.id})::int as history,
        (select count(*) from public.notification_outbox where early_recall_id=${item.id})::int as outbox`;
      assert.equal(after!.history-before!.history,['confirm_return','hr_validate'].includes(action)?2:1,`${action}: history delta`);
      assert.equal(after!.outbox-before!.outbox,action==='confirm_return'?2:['pm_approve','travel_booked'].includes(action)?1:0,`${action}: outbox delta`);
      if(action==='confirm_return') { assert.equal(changed.status,'OS_GENERATED'); assert.equal(changed.os_generated_days,8); }
    }
  }
  await createRecall('PM'); await createRecall('SUPER_ADMIN');
  await invoke('HOD','/early-recall-workflow',{action:'create',...recallInput,employeeId:other!.id},403);
  const foreignRecall = await createRecall('PM',other!.id);
  await recallAction(foreignRecall.id,'detail','HOD',{},403);
  await recallAction(foreignRecall.id,'submit','HOD',{},403);
  await recallAction(foreignRecall.id,'detail','EMPLOYEE',{},403);
  const hodList = await invoke('HOD','/early-recall-workflow',{action:'list'});
  assert.ok((hodList.items as {department:string}[]).every(i=>i.department==='HRMD'));
  const invalid = await createRecall();
  for(const role of USER_ROLES) {
    await recallAction(invalid.id,'detail',role);
    await recallAction(foreignRecall.id,'detail',role,{},['EMPLOYEE','ADMIN_DEPT','HOD'].includes(role)?403:200);
  }
  for(const [action,role] of [['pm_approve','PM'],['ga_start','GA'],['travel_booked','GA'],['acknowledge','EMPLOYEE'],
    ['reject','HR'],['return_revision','HR']] as const) await recallAction(invalid.id,action,role,{},409);
  await recallAction(invalid.id,'hr_validate','HR',{},409);
  await recallAction(invalid.id,'confirm_return','GA',{actualReturnDate:'2026-11-07'},409);
  await recallAction(invalid.id,'update','HOD',{...recallInput,proposedReturnDate:'2026-10-31'},400);
  const race = await prepareRecall('PENDING_HR_VALIDATION');
  const raced = await Promise.all([request('HR','/early-recall-workflow',{action:'hr_validate',earlyRecallId:race.id}),request('HR','/early-recall-workflow',{action:'hr_validate',earlyRecallId:race.id})]);
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,409]);checks+=2;
  const done = await prepareRecall('TRAVEL_BOOKED');
  // #12: an actual return after today is rejected and no OS is generated.
  await admin`update public.early_recall_requests set approved_leave_end=${addDays(businessDate(),10)} where id=${done.id}`;
  const futureReturn = await check(request('GA','/early-recall-workflow',{action:'confirm_return',earlyRecallId:done.id,
    remarks:'Future return',actualReturnDate:addDays(businessDate(),1)}),400);
  assert.match((await futureReturn.json() as {message:string}).message,/tidak boleh melebihi hari ini/);
  assert.equal((await admin`select count(*)::int as n from public.employee_os_ledger where early_recall_id=${done.id}`)[0]?.n,0);
  assert.equal((await admin`select status from public.early_recall_requests where id=${done.id}`)[0]?.status,'TRAVEL_BOOKED');
  await admin`update public.early_recall_requests set approved_leave_end=${recallInput.approvedLeaveEnd} where id=${done.id}`;
  await recallAction(done.id,'confirm_return','GA',{actualReturnDate:'2026-11-07'});
  const countsBefore = await admin`select (select count(*) from public.early_recall_status_history where early_recall_id=${done.id})::int as history,
    (select count(*) from public.notification_outbox where early_recall_id=${done.id})::int as outbox`;
  await recallAction(done.id,'confirm_return','GA',{actualReturnDate:'2026-11-07'});
  assert.deepEqual(await admin`select (select count(*) from public.early_recall_status_history where early_recall_id=${done.id})::int as history,
    (select count(*) from public.notification_outbox where early_recall_id=${done.id})::int as outbox`,countsBefore);
  assert.equal(countsBefore[0]?.outbox,4);
  // #13: a leave period already converted into OS (done: 1–14 Nov) cannot be recalled again.
  await admin`update public.early_recall_requests set status='CANCELLED',cancelled_by_user_id=${userIds.get('SUPER_ADMIN')!},
    cancelled_at=now(),cancellation_reason='Fixture complete' where employee_id=${owner!.id}
    and status not in ('OS_GENERATED','REJECTED','CANCELLED','RETURNED_TO_SITE')`;
  const overlapInput = { ...recallInput, approvedLeaveStart:'2026-11-10', approvedLeaveEnd:'2026-11-20', proposedReturnDate:'2026-11-12' };
  const overlap = await check(request('HOD','/early-recall-workflow',{action:'create',...overlapInput}),400);
  assert.match((await overlap.json() as {message:string}).message,/sudah pernah dikonversi menjadi OS/);
  const separateInput = { ...recallInput, approvedLeaveStart:'2026-10-01', approvedLeaveEnd:'2026-10-14', proposedReturnDate:'2026-10-07' };
  const separate = (await invoke('HOD','/early-recall-workflow',{action:'create',...separateInput})).item as {id:string;status:string};
  assert.equal(separate.status,'DRAFT');
  const moved = await check(request('HOD','/early-recall-workflow',{action:'update',earlyRecallId:separate.id,remarks:'Move into converted period',...overlapInput}),400);
  assert.match((await moved.json() as {message:string}).message,/sudah pernah dikonversi menjadi OS/);
  const collisionRecall = await prepareRecall('PENDING_PM_APPROVAL');
  const [generator] = await admin`select pg_get_functiondef('public.generate_trf_number()'::regprocedure) as definition`;
  const [existingTrf] = await admin`select id from public.trfs limit 1`;
  await admin`update public.trfs set trf_number='TRF-COLLISION-PROBE' where id=${existingTrf!.id}`;
  await admin`create sequence public.wp4_collision_probe`;
  try {
    await admin.unsafe(`CREATE OR REPLACE FUNCTION public.generate_trf_number() RETURNS trigger LANGUAGE plpgsql AS $probe$
      BEGIN IF NEW.trf_number IS NULL THEN
        IF nextval('public.wp4_collision_probe')=1 THEN NEW.trf_number:='TRF-COLLISION-PROBE';
        ELSE NEW.trf_number:='TRF-' || to_char(now(),'YYYYMMDD') || '-' || lpad(floor(random()*900+100)::text,3,'0'); END IF;
      END IF; RETURN NEW; END $probe$`);
    await recallAction(collisionRecall.id,'pm_approve','PM');
    assert.ok(Number((await admin`select last_value from public.wp4_collision_probe`)[0]?.last_value)>=2);
    assert.equal((await admin`select count(*)::int as total from public.notification_outbox where early_recall_id=${collisionRecall.id}`)[0]?.total,1);
    const exhausted = await prepareRecall('PENDING_PM_APPROVAL');
    await admin`alter sequence public.wp4_collision_probe restart with 1`;
    await admin.unsafe(`CREATE OR REPLACE FUNCTION public.generate_trf_number() RETURNS trigger LANGUAGE plpgsql AS $probe$
      BEGIN IF NEW.trf_number IS NULL THEN PERFORM nextval('public.wp4_collision_probe');
        NEW.trf_number:='TRF-COLLISION-PROBE'; END IF; RETURN NEW; END $probe$`);
    await recallAction(exhausted.id,'pm_approve','PM',{},409);
    assert.equal(Number((await admin`select last_value from public.wp4_collision_probe`)[0]?.last_value),5);
    assert.equal((await admin`select status from public.early_recall_requests where id=${exhausted.id}`)[0]?.status,'PENDING_PM_APPROVAL');
    assert.equal((await admin`select count(*)::int as total from public.notification_outbox where early_recall_id=${exhausted.id}`)[0]?.total,0);
  } finally {
    await admin.unsafe(generator!.definition);
    await admin`drop sequence public.wp4_collision_probe`;
  }
  // Outbox failure must roll back the routine's status, linked TRF, and history writes.
  const rollback = await prepareRecall('PENDING_PM_APPROVAL');
  await admin`revoke insert on public.notification_outbox from trf_auth_runtime`;
  try { await recallAction(rollback.id,'pm_approve','PM',{},500); }
  finally { await admin`grant insert on public.notification_outbox to trf_auth_runtime`; }
  assert.equal((await admin`select status from public.early_recall_requests where id=${rollback.id}`)[0]?.status,'PENDING_PM_APPROVAL');
  const [cycle] = await admin`select id from public.employee_site_cycles where employee_id=${owner!.id} limit 1`;
  // Native roster routines preserve movement sequencing and successor creation.
  // Dates are relative to today because actual movements cannot be in the future (#12).
  const day = (offset: number) => addDays(businessDate(), offset);
  for(const role of ['GA','HR','SUPER_ADMIN'] as const) {
    const [movementEmployee] = await admin`insert into public.employees(employee_code,employee_name,department)
      values (${randomUUID()},'Movement fixture','HRMD') returning id`;
    const pattern = (await admin`select id from public.roster_patterns where code='8:2'`)[0]!;
    const assignment = (await admin`insert into public.employee_roster_assignments(employee_id,roster_pattern_id,effective_from,source_type)
      values (${movementEmployee!.id},${pattern.id},${day(-70)},'INITIAL_IMPORT') returning id`)[0]!;
    const [c] = await admin`insert into public.employee_site_cycles(employee_id,roster_assignment_id,site_location_id,cycle_number,
      planned_site_in,planned_site_out,planned_leave_start,planned_leave_end,actual_site_in,status,source_type,source_reference)
      values (${movementEmployee!.id},${assignment.id},${site.id},1,${day(-70)},${day(-14)},${day(-14)},${day(-1)},${day(-70)},'ON_SITE','BASELINE_MANIFEST',${randomUUID()}) returning id`;
    const future = await check(request(role,'/roster-operations',{action:'confirm_site_out',siteCycleId:c!.id,actualSiteOut:day(1),remarks:'Future site out'}),400);
    assert.match((await future.json() as {message:string}).message,/tidak boleh melebihi hari ini/);
    assert.equal((await admin`select status from public.employee_site_cycles where id=${c!.id}`)[0]?.status,'ON_SITE');
    assert.equal((await admin`select count(*)::int as n from public.employee_os_ledger where employee_id=${movementEmployee!.id}`)[0]?.n,0);
    await invoke(role,'/roster-operations',{action:'confirm_site_out',siteCycleId:c!.id,actualSiteOut:day(-14),remarks:'Site out test'});
    await invoke(role,'/roster-operations',{action:'confirm_leave_start',siteCycleId:c!.id,actualLeaveStart:day(1),remarks:'Future leave'},400);
    await invoke(role,'/roster-operations',{action:'confirm_leave_start',siteCycleId:c!.id,actualLeaveStart:day(-14),remarks:'Leave test'});
    await invoke(role,'/roster-operations',{action:'confirm_return',siteCycleId:c!.id,returnToSiteDate:day(1),remarks:'Future return'},400);
    const returned = await invoke(role,'/roster-operations',{action:'confirm_return',siteCycleId:c!.id,returnToSiteDate:day(0),remarks:'Return test'});
    assert.equal((returned.result as {successor_cycle_status:string}).successor_cycle_status,'ON_SITE');
  }
  assert.ok(cycle);
  // Separate employee keeps FIFO assertions independent of recall-generated buckets.
  for(const [generated,days] of [['2026-01-01',3],['2026-02-01',5]] as const)
    await admin`insert into public.employee_os_ledger(employee_id,source_type,source_reference,generated_date,original_days,remaining_days)
      values (${other!.id},'OVERSTAY',${randomUUID()},${generated},${days},${days})`;
  await invoke('HR','/roster-operations',{action:'consume_os',employeeId:other!.id,requestedDays:4,operationKey:randomUUID(),referenceType:'TEST',remarks:'FIFO test'});
  const balances = await admin`select remaining_days from public.employee_os_ledger where employee_id=${other!.id} order by generated_date,created_at`;
  assert.deepEqual(balances.map(b=>b.remaining_days),[0,4]);
  await invoke('HR','/roster-operations',{action:'consume_os',employeeId:other!.id,requestedDays:100,operationKey:randomUUID(),referenceType:'TEST',remarks:'Insufficient balance'},400);
  assert.deepEqual((await admin`select remaining_days from public.employee_os_ledger where employee_id=${other!.id} order by generated_date,created_at`).map(b=>b.remaining_days),[0,4]);
  await invoke('SUPER_ADMIN','/roster-operations',{action:'consume_os',employeeId:other!.id,requestedDays:1,operationKey:randomUUID(),referenceType:'TEST',remarks:'FIFO admin'});
  for(const role of ['HR','SUPER_ADMIN'] as const) await invoke(role,'/roster-operations',{action:'adjust_os',adjustmentType:'ADD_BUCKET',employeeId:owner!.id,
    days:2,newCycleNumber:0,earnedSiteCycleId:cycle!.id,operationKey:randomUUID(),referenceNumber:'TEST-REFERENCE',remarks:'Manual test',generatedDate:'2026-03-01'});
  const ledger = await invoke('HOD','/roster-operations',{action:'os_ledger'});
  assert.ok((ledger.items as {employee:{department:string}}[]).every(i=>i.employee.department==='HRMD'));
  const hodSnapshot = await invoke('HOD','/manpower-dashboard',{action:'snapshot',asOfDate:'2026-11-24'});
  const snapshot = hodSnapshot.snapshot as {scope:{visibility:string};employees:{department:string}[]};
  assert.equal(snapshot.scope.visibility,'OWN_DEPARTMENT_ONLY'); assert.ok(snapshot.employees.every(i=>i.department==='HRMD'));
  const hrSnapshot = (await invoke('HR','/manpower-dashboard',{action:'snapshot',asOfDate:'2026-11-24'})).snapshot as {summary:{active_employee_total:number}};
  assert.ok(hrSnapshot.summary.active_employee_total > (hodSnapshot.snapshot as typeof hrSnapshot).summary.active_employee_total);
  const rosterPattern = (await admin`select id from public.roster_patterns where code='8:2'`)[0]!;
  const foreignAssignment = (await admin`insert into public.employee_roster_assignments(employee_id,roster_pattern_id,effective_from,source_type)
    values (${other!.id},${rosterPattern.id},'2026-09-01','INITIAL_IMPORT') returning id`)[0]!;
  await admin`insert into public.employee_site_cycles(employee_id,roster_assignment_id,site_location_id,cycle_number,
    planned_site_in,planned_site_out,planned_leave_start,planned_leave_end,actual_site_in,status,source_type)
    values (${other!.id},${foreignAssignment.id},${site.id},1,'2026-09-01','2026-10-27','2026-10-27','2026-11-09','2026-09-01','ON_SITE','BASELINE_MANIFEST')`;
  const hodQueue = await invoke('HOD','/roster-operations',{action:'queue',asOfDate:'2026-11-24'});
  const hrQueue = await invoke('HR','/roster-operations',{action:'queue',asOfDate:'2026-11-24'});
  assert.ok((hodQueue.items as {department:string}[]).every(i=>i.department==='HRMD'));
  assert.ok((hrQueue.items as {department:string}[]).some(i=>i.department==='Survey'));
  for (const role of USER_ROLES.filter((r) => r !== 'EMPLOYEE')) {
    await invoke(role,'/auth/change-password',{currentPassword:password,newPassword:'RoleChanged123!'});
  }
  // Password change preserves the caller's session and atomically revokes other sessions.
  const secondLogin = await check(login('employee_dummy',password),200);
  const secondCookie = secondLogin.headers.get('Set-Cookie')!.split(';')[0]!;
  await invoke('EMPLOYEE','/auth/change-password',{currentPassword:'incorrect',newPassword:'Changed123!'},400);
  await invoke('EMPLOYEE','/auth/change-password',{currentPassword:password,newPassword:'weak'},400);
  await invoke('EMPLOYEE','/auth/change-password',{currentPassword:password,newPassword:'Changed123!'});
  await check(app.request('/auth/me',{headers:{Cookie:secondCookie}}),401);
  await check(app.request('/auth/me',{headers:{Cookie:cookies.get('EMPLOYEE')!}}),200);
  await check(login('employee_dummy',password),401); await check(login('employee_dummy','Changed123!'),200);
  const attemptKey = createHash('sha256').update('CHANGE_PASSWORD:' + userIds.get('EMPLOYEE')!).digest('hex');
  await admin`delete from public.app_login_attempts where identifier_hash=${attemptKey}`;
  for(let attempt=0;attempt<10;attempt++) await invoke('EMPLOYEE','/auth/change-password',{currentPassword:'incorrect',newPassword:'Attempted123!'},400);
  await invoke('EMPLOYEE','/auth/change-password',{currentPassword:'Changed123!',newPassword:'Attempted123!'},429);
  // Login is also limited per client IP, so spraying many usernames from one address stops at 30 failures.
  const ipLogin = (username: string, ip: string) => app.request('/auth/login',{ method:'POST',headers:{ Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':ip },body:JSON.stringify({username,password:'wrong-password'}) });
  for(let attempt=0;attempt<30;attempt++) await check(ipLogin(`spray${attempt}`,'203.0.113.7'),401);
  await check(ipLogin('spray-extra','203.0.113.7'),429);
  await check(ipLogin('spray-extra','203.0.113.8'),401);
  // #18 / D14: the legacy overstay formula is the official rule (extra site days x off/on, per roster pattern).
  // Rounding differs per pattern on purpose: 4:2 and 5:2 round down; 6:2, 8:2 and 10:2 round up when the remainder is over half.
  const overstayCases: [string, number, number][] = [
    ['4:2',0,0],['4:2',1,0],['4:2',3,1],['4:2',4,2],
    ['5:2',2,0],['5:2',3,1],['5:2',4,1],['5:2',5,2],
    ['6:2',1,0],['6:2',2,1],['6:2',3,1],['6:2',4,1],['6:2',5,2],
    ['8:2',2,0],['8:2',3,1],['8:2',4,1],['8:2',6,1],['8:2',7,2],
    ['10:2',2,0],['10:2',3,1],['10:2',5,1],['10:2',8,2],
  ];
  for (const [roster, extraDays, osDays] of overstayCases) {
    const [row] = await admin<{ days: number }[]>`select public.calculate_overstay_os_days(${roster}, ${extraDays}) as days`;
    assert.equal(row?.days, osDays, `Overstay OS for roster ${roster} with ${extraDays} extra site days`);
  }
  await assert.rejects(admin`select public.calculate_overstay_os_days('7:7', 3)`, /belum didukung/);
  console.log(`WP4 native PostgreSQL integration passed: ${checks} HTTP assertions; action/role matrices, Recall/OS/FIFO, atomic outbox, random credentials, session revocation, dev-only seed.`);
} finally {
  if (fixtureDatabase) {
    // This database was checked empty before creating any fixtures; no user dataset is removed.
    await admin`truncate public.trfs,public.users,public.employees,public.reference_master,public.locations,public.roster_patterns cascade`;
  }
  await runtime?.end(); await observer.end(); await admin.end();
}
