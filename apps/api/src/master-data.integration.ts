import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { verify } from '@node-rs/argon2';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { USER_ROLES, businessDate, businessWeekStart, type UserRole } from '@trf/shared';
import { openDatabase } from './db/connection.ts';
import { createApp } from './app.ts';
import { createUsersService } from './modules/users/service.ts';

const admin = openDatabase();
let runtime: ReturnType<typeof postgres> | undefined;
const users: string[] = [], employees: string[] = [], trfs: string[] = [], hotels: string[] = [], references: string[] = [], locations: string[] = [];
const roleUsers = new Map<UserRole, string>(), cookies = new Map<UserRole, string>();
let checks = 0;
const origin = 'https://meong-mms.org';
try {
  const [database] = await admin`select current_database() as name`;
  assert.ok(database?.name.endsWith('_test'), 'Use an isolated disposable database ending in _test');
  assert.ok(database);
  await migrate(drizzle(admin), { migrationsFolder: resolve(process.env.DB_MIGRATIONS_DIR ?? '../../db/migrations') });
  const [existing] = await admin`select count(*)::int as total from public.users`;
  assert.equal(existing?.total, 0, 'Master-data integration requires an empty dedicated database');
  const password = randomBytes(32).toString('hex');
  const [exists] = await admin`select 1 from pg_roles where rolname='trf_wp3_test_runtime'`;
  await admin.unsafe(`${exists ? 'ALTER' : 'CREATE'} ROLE trf_wp3_test_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}'`);
  await admin`grant trf_auth_runtime to trf_wp3_test_runtime`;
  runtime = postgres({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5432), database: database.name,
    username: 'trf_wp3_test_runtime', password, max: 4, prepare: false, onnotice: () => {} });
  const app = createApp(runtime, origin);
  const [privileges] = await runtime`select has_column_privilege(current_user,'public.users','password_hash','UPDATE') as password_update,
    has_table_privilege(current_user,'public.users','DELETE') as user_delete,
    has_column_privilege(current_user,'public.notifications','title','UPDATE') as notification_title`;
  assert.equal(privileges?.password_update, false); assert.equal(privileges?.user_delete, false); assert.equal(privileges?.notification_title, false);
  const employee = async (department: string) => {
    const id = randomUUID(); await admin`insert into public.employees(id,employee_code,employee_name,department)
      values (${id},${id},'WP3 Employee',${department})`; employees.push(id); return id;
  };
  const owner = await employee('HRMD'), colleague = await employee('HRMD'), other = await employee('Survey');
  for (const role of USER_ROLES) {
    const id = randomUUID(), token = randomBytes(32).toString('base64url');
    await admin`insert into public.users(id,username,email,role,department,employee_id,is_active,must_change_password)
      values (${id},${id},${id + '@example.invalid'},${role},'HRMD',${role === 'EMPLOYEE' ? owner : null},true,false)`;
    users.push(id); roleUsers.set(role, id); cookies.set(role, '__Host-trf-session=' + token);
    if (role === 'EMPLOYEE') await admin`update public.employees set user_id=${id} where id=${owner}`;
    await admin`insert into public.app_sessions(user_id,token_hash,expires_at)
      values (${id},${createHash('sha256').update(token).digest('hex')},now()+interval '30 minutes')`;
    await admin`insert into public.notifications(user_id,title,message) values (${id},'WP3','Private notification')`;
  }
  const request = (role: UserRole | null, path: string, method = 'GET', body?: unknown) => app.request(path, {
    method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(role ? { Cookie: cookies.get(role)! } : {}), ...(path==='/trfs' && method==='POST' ? {'If-Match':'"0"'} : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const expectStatus = async (pending: Response | Promise<Response>, status: number) => {
    const response = await pending;
    assert.equal(response.status, status, `HTTP check ${checks}: expected ${status}, received ${response.status}`); checks++;
    const text = await response.clone().text();
    assert.ok(!/password_?hash/i.test(text), 'A response exposed a password hash');
    return response;
  };
  const body = { username: randomUUID(), email: 'managed@example.invalid', role: 'HR', account_employee_id: owner };
  await admin`insert into employee_management_audit(operation_key,action,employee_id,employee_code_snapshot,actor_user_id,after_data)
    values (${`EMPLOYEE_SOURCE:${randomUUID()}`},'UPDATE',${owner},'SOURCE-FIXTURE',${roleUsers.get('SUPER_ADMIN')!},
      ${JSON.stringify({sourceAsOfDate:'2026-12-15',source:{companyCode:'DEMO',supervisorCode:'9000002',supervisorName:'Source Supervisor',siteName:'Source Site',plannedD1:'2026-12-26',status:'D23'}})}::jsonb)`;
  const sourceList = await (await expectStatus(request('HR','/employee-management','POST',{action:'list'}),200)).json() as {
    items:{employee_id:string;sourceInfo?:{status:string;asOfDate:string;statusInfo:{dayNumber:number}}}[]};
  const sourceInfo = sourceList.items.find(row=>row.employee_id===owner)?.sourceInfo;
  assert.equal(sourceInfo?.status,'D23');assert.equal(sourceInfo?.asOfDate,'2026-12-15');assert.equal(sourceInfo?.statusInfo.dayNumber,23);
  // An older snapshot arriving later must not replace the newer source day.
  for (const sourceAsOfDate of ['2026-12-14', null]) {
    await admin`insert into employee_management_audit(operation_key,action,employee_id,employee_code_snapshot,actor_user_id,after_data,created_at)
      values (${`EMPLOYEE_SOURCE:${randomUUID()}`},'UPDATE',${owner},'SOURCE-FIXTURE',${roleUsers.get('SUPER_ADMIN')!},
      ${JSON.stringify({sourceAsOfDate,source:{companyCode:'DEMO',supervisorCode:'9000002',supervisorName:'Source Supervisor',siteName:'Source Site',plannedD1:'2026-12-26',status:'D22'}})}::jsonb,
      now()+interval '1 day')`;
  }
  const orderedSources = await (await expectStatus(request('HR','/employee-management','POST',{action:'list'}),200)).json() as typeof sourceList;
  assert.equal(orderedSources.items.find(row=>row.employee_id===owner)?.sourceInfo?.status,'D23');
  // More employees than one response may hold: every one must stay reachable by page and by search.
  const bulk = (await admin<{ id: string }[]>`insert into employees(employee_code,employee_name,department,is_active)
    select 'BULK-'||lpad(n::text,4,'0'),'Bulk Employee '||lpad(n::text,4,'0'),'Survey',n>5 from generate_series(1,1010) n returning id`).map(row=>row.id);
  employees.push(...bulk);
  const list = async (input: object) => await (await expectStatus(request('HR','/employee-management','POST',{action:'list',...input}),200)).json() as {
    items:{employee_id:string;employee_code:string}[]; total:number; returned:number; summary:{total:number;active:number;planned:number}};
  const [everyone] = await admin`select count(*)::int as total from employees`;
  const seen = new Set<string>();
  for (let offset=0; offset<everyone!.total; offset+=500) {
    const page = await list({limit:500,offset});
    assert.equal(page.total,everyone!.total); assert.equal(page.returned,page.items.length);
    page.items.forEach(row=>seen.add(row.employee_id));
  }
  assert.equal(seen.size,everyone!.total,'Paging must reach every employee exactly once');
  const found = await list({search:' bulk-1010 ',limit:50});
  assert.deepEqual(found.items.map(row=>row.employee_code),['BULK-1010']); assert.equal(found.total,1);
  assert.equal(found.summary.total,everyone!.total,'Summary covers the whole directory, not the search result');
  assert.equal((await list({search:'%'})).total,0,'Search text is literal, not a pattern');
  const beyond = await list({search:'bulk-1010',limit:50,offset:50});
  assert.equal(beyond.total,1); assert.equal(beyond.items.length,0);
  assert.ok((await list({search:'bulk-0001',includeInactive:false})).total===0);
  for (const invalid of [{limit:0},{limit:1001},{limit:1.5},{offset:-1}])
    await expectStatus(request('HR','/employee-management','POST',{action:'list',...invalid}),400);
  const options = await (await expectStatus(request('HR','/roster-operations','POST',{action:'os_adjustment_options'}),200)).json() as {employees:{id:string}[]};
  const [active] = await admin`select count(*)::int as total from employees where is_active`;
  assert.equal(options.employees.length,active!.total,'The OS adjustment picker must offer every active employee');
  await expectStatus(request('SUPER_ADMIN','/users','POST',{...body,account_employee_id:null}),400);
  await expectStatus(request('SUPER_ADMIN','/users','POST',{...body,account_employee_id:randomUUID()}),400);
  await expectStatus(request(null,'/locations','POST',{name:'Test Site',code:'SITE-TEST'}),401);
  for (const role of USER_ROLES) {
    const response = await expectStatus(request(role,'/locations','POST',{name:`Site ${role}`,code:`SITE-${role}`}),
      role === 'HR' || role === 'SUPER_ADMIN' ? 201 : 403);
    if (response.status === 201) {
      const site = await response.json() as {id:string;type:string}; locations.push(site.id);
      assert.equal(site.type,'SITE');
    }
  }
  await expectStatus(request('HR','/locations','POST',{name:'Duplicate',code:' site-hr '}),409);
  await expectStatus(request('HR','/locations','POST',{name:' ',code:'EMPTY'}),400);
  await expectStatus(request('HR','/locations','POST',{name:'Wrong type',code:'OTHER',type:'AIRPORT'}),400);
  const managed = await (await expectStatus(request('SUPER_ADMIN', '/users', 'POST', body), 201)).json() as {
    user: { id: string; mustChangePassword: boolean; accountEmployeeId: string }; temporaryPassword: string;
  };
  users.push(managed.user.id);
  assert.equal(managed.user.mustChangePassword, true);
  assert.equal(managed.user.accountEmployeeId, owner);
  const [managedOwner] = await admin`select employee_code from employees where id=${owner}`;
  assert.equal(managed.temporaryPassword, managedOwner!.employee_code, 'Linked role accounts start with their PIC Employee ID');
  const [secret] = await admin`select password_hash from public.users where id=${managed.user.id}`;
  assert.ok(secret);
  assert.ok(secret?.password_hash.startsWith('$argon2id$'));
  assert.ok(await verify(secret.password_hash, managed.temporaryPassword));
  // A role account remains tied to the person who owns its credentials and history.
  await expectStatus(request('SUPER_ADMIN','/users/'+managed.user.id,'PUT',{account_employee_id:colleague}),409);
  await expectStatus(request('SUPER_ADMIN','/users/'+managed.user.id,'PUT',{account_employee_id:null}),409);
  await expectStatus(request('SUPER_ADMIN','/users/'+roleUsers.get('HR')!,'PUT',{account_employee_id:colleague}),409);
  const [ownerAfterRejectedTransfer] = await admin`select account_employee_id,password_hash from users where id=${managed.user.id}`;
  assert.equal(ownerAfterRejectedTransfer!.account_employee_id,owner);
  assert.equal(ownerAfterRejectedTransfer!.password_hash,secret.password_hash);
  const second = await (await expectStatus(request('SUPER_ADMIN', '/users', 'POST', { ...body, username: randomUUID(), email: 'second@example.invalid' }), 201)).json() as typeof managed;
  users.push(second.user.id); assert.equal(second.temporaryPassword, managedOwner!.employee_code);
  const [secondSecret] = await admin`select password_hash from users where id=${second.user.id}`;
  assert.notEqual(secondSecret!.password_hash, secret.password_hash, 'Each account keeps an independently salted hash');
  assert.ok(await verify(secondSecret!.password_hash, second.temporaryPassword));
  const managementPaths = ['/users', '/employees', '/hotels', '/reference', '/locations?keyword=WP3&type=CITY', '/notifications', '/dashboard/stats', '/dashboard/weekly'];
  for (const path of managementPaths) await expectStatus(request(null, path), 401);
  for (const role of USER_ROLES) {
    const adminOnly = role === 'SUPER_ADMIN', hr = role === 'HR' || adminOnly, ga = role === 'GA' || adminOnly;
    for (const path of managementPaths) await expectStatus(request(role, path), path === '/users' && !adminOnly || path === '/hotels' && !ga ? 403 : 200);
    const create = await expectStatus(request(role, '/users', 'POST', { ...body, username: randomUUID(), email: randomUUID() + '@example.invalid' }), adminOnly ? 201 : 403);
    if (adminOnly) users.push(((await create.json()) as typeof managed).user.id);
    await expectStatus(request(role, '/users/' + second.user.id, 'PUT', { department: 'Updated' }), adminOnly ? 200 : 403);
    await expectStatus(request(role, '/users/' + second.user.id, 'DELETE'), adminOnly ? 200 : 403);
    await expectStatus(request(role, '/users/' + second.user.id + '/deactivate', 'POST'), adminOnly ? 200 : 403);
    await expectStatus(request(role, '/users/' + second.user.id + '/enable', 'POST'), adminOnly ? 200 : 403);
    const input = { employee_name: 'WP3 basic', employee_code: randomUUID(), department: 'HRMD', section: '-', job_title: '-', phone: '' };
    const createdEmployee = await expectStatus(request(role, '/employees', 'POST', input), hr ? 201 : 403);
    const target = await employee('HRMD');
    if (hr) employees.push((await createdEmployee.json() as { id: string }).id);
    await expectStatus(request(role, '/employees/' + target, 'PUT', { employee_name: 'Updated' }), hr ? 200 : 403);
    await expectStatus(request(role, '/employees/' + target, 'DELETE'), hr ? 200 : 403);
    const hotelId = randomUUID(); hotels.push(hotelId);
    await admin`insert into public.hotels(id,name) values (${hotelId},${hotelId})`;
    const createdHotel = await expectStatus(request(role, '/hotels', 'POST', { name: 'WP3 ' + randomUUID(), totalRooms: 10 }), ga ? 201 : 403);
    if (ga) hotels.push((await createdHotel.json() as { id: string }).id);
    await expectStatus(request(role, '/hotels/' + hotelId, 'PUT', { name: 'WP3 ' + randomUUID(), totalRooms: null }), ga ? 200 : 403);
    await expectStatus(request(role, '/hotels/' + hotelId, 'DELETE'), ga ? 200 : 403);
    const [notification] = await admin`select id from public.notifications where user_id=${roleUsers.get(role)!} limit 1`;
    const ownList = await (await expectStatus(request(role, '/notifications?userId=' + managed.user.id), 200)).json() as { id: string; userId: string }[];
    assert.ok(ownList.every((row) => row.userId === roleUsers.get(role)));
    await expectStatus(request(role, '/notifications/' + notification!.id + '/read', 'POST'), 200);
    await expectStatus(request(role, '/notifications/read-all', 'POST', { userId: managed.user.id }), 200);
  }
  const listed = await (await expectStatus(request('SUPER_ADMIN', '/users'), 200)).text();
  assert.ok(!listed.includes('temporaryPassword') && !listed.includes(secret.password_hash) && !listed.includes('passwordHash'));
  await expectStatus(request('SUPER_ADMIN', '/users', 'POST', body), 409);
  // 0015: one email may serve several accounts; only the username must be unique.
  const sharedEmail = await (await expectStatus(request('SUPER_ADMIN', '/users', 'POST', { ...body, username: randomUUID() }), 201)).json() as typeof managed;
  users.push(sharedEmail.user.id);
  await expectStatus(request('SUPER_ADMIN','/users','POST',{...body,username:randomUUID(),role:'EMPLOYEE'}),400);
  await expectStatus(request('SUPER_ADMIN','/users','POST',{...body,username:randomUUID(),role:'EMPLOYEE',employee_id:colleague}),400);
  for (const role of ['HOD','ADMIN_DEPT']) {
    await expectStatus(request('SUPER_ADMIN','/users','POST',{...body,username:randomUUID(),role,department:'  '}),400);
    const scoped = await (await expectStatus(request('SUPER_ADMIN','/users','POST',{
      ...body,username:randomUUID(),role,department:' HRMD ' }),201)).json() as typeof managed;
    users.push(scoped.user.id);
    await expectStatus(request('SUPER_ADMIN','/users/' + scoped.user.id,'PUT',{department:'  '}),400);
    await expectStatus(request('SUPER_ADMIN','/users/' + scoped.user.id,'PUT',{username:randomUUID()}),200);
  }
  await expectStatus(request('SUPER_ADMIN','/users/' + managed.user.id,'PUT',{role:'HOD'}),400);
  await expectStatus(request('SUPER_ADMIN','/users/' + managed.user.id,'PUT',{role:'EMPLOYEE',employee_id:colleague}),400);
  await expectStatus(request('SUPER_ADMIN','/users/' + managed.user.id,'PUT',{role:'HOD',department:'HRMD'}),200);
  await expectStatus(request('SUPER_ADMIN','/users/' + managed.user.id,'PUT',{department:' ' }),400);
  const existingEmployeeUser = roleUsers.get('EMPLOYEE')!;
  await expectStatus(request('SUPER_ADMIN','/users/' + existingEmployeeUser,'PUT',{username:randomUUID()}),200);
  const [primaryBeforeEdit]=await admin`select * from users where id=${existingEmployeeUser}`;
  const [profileBeforeEdit]=await admin`select * from employees where id=${owner}`;
  const editedUsername=`edited.employee.${randomUUID()}`;
  await expectStatus(request('SUPER_ADMIN','/users/'+existingEmployeeUser,'PUT',{
    username:editedUsername,email:'edited-employee@example.invalid',role:'EMPLOYEE',department:'Survey'}),200);
  const [primaryAfterEdit]=await admin`select * from users where id=${existingEmployeeUser}`;
  assert.equal(primaryAfterEdit!.username,editedUsername);assert.equal(primaryAfterEdit!.email,'edited-employee@example.invalid');
  assert.equal(primaryAfterEdit!.department,'Survey');assert.equal(primaryAfterEdit!.role,'EMPLOYEE');
  assert.equal(primaryAfterEdit!.password_hash,primaryBeforeEdit!.password_hash);
  assert.deepEqual((await admin`select * from employees where id=${owner}`)[0],profileBeforeEdit,'Account edits do not silently transfer the Employee profile');
  const additionalRole=await (await expectStatus(request('SUPER_ADMIN','/users','POST',{
    username:`${editedUsername}.hod`,email:'edited-employee@example.invalid',role:'HOD',department:'HRMD',account_employee_id:owner}),201)).json() as typeof managed;
  users.push(additionalRole.user.id);
  assert.equal(additionalRole.user.accountEmployeeId,owner);assert.equal(additionalRole.temporaryPassword,managedOwner!.employee_code);
  assert.deepEqual((await admin`select * from users where id=${existingEmployeeUser}`)[0],primaryAfterEdit,'Adding a role preserves the entire primary account');
  assert.deepEqual((await admin`select * from employees where id=${owner}`)[0],profileBeforeEdit);
  const [roleAudit]=await admin`select after_data from admin_audit where entity='USER' and entity_id=${additionalRole.user.id} and action='CREATE'`;
  assert.equal(roleAudit!.after_data.account_employee_id,owner);
  // A department change ends the account's active sessions; restore the shared fixture and sign it in again.
  await expectStatus(request('EMPLOYEE','/notifications'),401);
  await expectStatus(request('SUPER_ADMIN','/users/'+existingEmployeeUser,'PUT',{department:'HRMD'}),200);
  const renewedToken=randomBytes(32).toString('base64url');
  await admin`insert into public.app_sessions(user_id,token_hash,expires_at)
    values (${existingEmployeeUser},${createHash('sha256').update(renewedToken).digest('hex')},now()+interval '30 minutes')`;
  cookies.set('EMPLOYEE','__Host-trf-session='+renewedToken);
  await expectStatus(request('SUPER_ADMIN','/users/' + existingEmployeeUser,'PUT',{employee_id:colleague}),400);
  await expectStatus(request('SUPER_ADMIN','/users/' + existingEmployeeUser,'PUT',{employee_id:randomUUID()}),400);
  await expectStatus(request('SUPER_ADMIN','/users/' + existingEmployeeUser,'PUT',{role:'GA'}),400);
  const competingUser = randomUUID();
  await admin`insert into public.users(id,username,email,role,employee_id,is_active,must_change_password)
    values (${competingUser},${competingUser},${competingUser + '@example.invalid'},'GA',${owner},true,false)`;
  await expectStatus(request('SUPER_ADMIN','/users/' + existingEmployeeUser,'PUT',{username:randomUUID()}),400);
  await admin`delete from public.users where id=${competingUser}`;
  await admin`update public.employees set is_active=false where id=${owner}`;
  await expectStatus(request('SUPER_ADMIN','/users/' + existingEmployeeUser,'PUT',{username:randomUUID()}),400);
  await admin`update public.employees set is_active=true where id=${owner}`;
  await expectStatus(request('SUPER_ADMIN','/users/' + managed.user.id,'PUT',{employee_id:other}),400);
  await expectStatus(request('SUPER_ADMIN', '/users', 'POST', { ...body, username: randomUUID(), email: 'invalid' }), 400);
  await expectStatus(request('SUPER_ADMIN', '/users/' + second.user.id, 'PUT', { password_hash: 'injected' }), 400);
  await expectStatus(request('SUPER_ADMIN', '/users/not-an-id', 'DELETE'), 400);
  await expectStatus(request('GA', '/hotels', 'POST', { name: ' ', totalRooms: -1 }), 400);
  await expectStatus(request('HR', '/employees/' + owner, 'PUT', { user_id: managed.user.id }), 400);
  await expectStatus(request('SUPER_ADMIN', '/users/' + randomUUID(), 'DELETE'), 404);
  // Backend M3: every user change is audited in the same transaction, without secrets.
  const audit = await admin`select action,actor_user_id,before_data,after_data from public.admin_audit
    where entity='USER' and entity_id=${second.user.id} order by created_at`;
  assert.deepEqual([...new Set(audit.map((row) => row.action))].sort(), ['CREATE', 'DEACTIVATE', 'ENABLE', 'UPDATE']);
  assert.ok(audit.every((row) => !JSON.stringify(row).includes('password_hash')), 'audit never stores the password hash');
  assert.ok(audit.some((row) => row.action === 'UPDATE' && row.after_data?.department === 'Updated'));
  const [foreign] = await admin`insert into public.notifications(user_id,title,message) values (${roleUsers.get('GA')!},'Private','Other user') returning id`;
  await expectStatus(request('EMPLOYEE', '/notifications/' + foreign!.id + '/read', 'POST'), 404);
  await expectStatus(request('SUPER_ADMIN', '/notifications/' + foreign!.id + '/read', 'POST'), 404);
  await expectStatus(request('EMPLOYEE', '/notifications/' + foreign!.id), 404);
  await expectStatus(request('EMPLOYEE', '/notifications/read-all', 'POST', { userId: roleUsers.get('GA')! }), 200);
  const [unread] = await admin`select is_read from public.notifications where id=${foreign!.id}`;
  assert.equal(unread?.is_read, false);
  for (let i = 0; i < 55; i++) await admin`insert into public.notifications(user_id,title,message) values (${roleUsers.get('EMPLOYEE')!},'Limit','Limit')`;
  assert.equal((await (await expectStatus(request('EMPLOYEE', '/notifications'), 200)).json() as unknown[]).length, 50);
  for (const [category, name, active] of [['DEPARTMENT','WP3 Dept',true], ['TRANSPORT','WP3 Car',true], ['DEPARTMENT','WP3 Hidden',false]] as const) {
    const id = randomUUID(); references.push(id); await admin`insert into public.reference_master(id,category,name,is_active) values (${id},${category},${name},${active})`;
  }
  const refs = await (await expectStatus(request('EMPLOYEE', '/reference'), 200)).json() as { departments: string[]; transports: string[] };
  assert.ok(refs.departments.includes('WP3 Dept') && !refs.departments.includes('WP3 Hidden') && refs.transports.includes('WP3 Car'));
  const carCities = await (await expectStatus(request('EMPLOYEE', '/locations?keyword=bolaang&types=CITY,SITE&provinces=Sulawesi%20Utara'), 200))
    .json() as { name: string; type: string; province: string }[];
  assert.equal(carCities.length, 8);
  assert.ok(carCities.every((city) => city.type === 'CITY' && city.province === 'Sulawesi Utara'));
  const gorontaloCities = await (await expectStatus(request('EMPLOYEE', '/locations?keyword=gorontalo&types=CITY,SITE'), 200))
    .json() as { name: string; type: string; province: string }[];
  for (const name of ['Gorontalo', 'Gorontalo Utara', 'Kota Gorontalo'])
    assert.ok(gorontaloCities.some((city) => city.name === name && city.type === 'CITY' && city.province === 'Gorontalo'));
  const flightLocations = await (await expectStatus(request('EMPLOYEE', '/locations?keyword=manado&types=AIRPORT'), 200))
    .json() as { type: string }[];
  assert.ok(flightLocations.every((location) => location.type === 'AIRPORT'));
  for (const [keyword, type, expected] of [
    ['Tolitoli', 'CITY', 'Tolitoli'],
    ['Sultan Iskandar Muda', 'AIRPORT', 'Sultan Iskandar Muda (BTJ) - Aceh'],
    ['Krueng Geukueh', 'TRAIN_STATION', 'Stasiun Krueng Geukueh - Aceh'],
    ['Ulee Lheue', 'SEAPORT', 'Pelabuhan Ulee Lheue - Aceh'],
  ] as const) {
    const found = await (await expectStatus(request('EMPLOYEE',
      `/locations?keyword=${encodeURIComponent(keyword)}&types=${type}`), 200)).json() as { name: string; type: string }[];
    assert.ok(found.some((location) => location.name === expected && location.type === type));
  }
  const [beforeReimport] = await admin`select count(*) as total from public.locations`;
  const locationMigration = readFileSync(resolve(process.env.DB_MIGRATIONS_DIR ?? '../../db/migrations',
    '0035_travel_locations_excel.sql'), 'utf8');
  await admin.begin(async (tx) => { await tx.unsafe(locationMigration); });
  const [afterReimport] = await admin`select count(*) as total from public.locations`;
  assert.equal(Number(afterReimport?.total), Number(beforeReimport?.total), 'Location import must be idempotent');
  for (let i = 0; i < 12; i++) {
    const id = randomUUID(); locations.push(id); await admin`insert into public.locations(id,name,type,is_active) values (${id},${'WP3 City ' + i},'CITY',true)`;
  }
  const results = await (await expectStatus(request('EMPLOYEE', '/locations?keyword=wp3&type=CITY'), 200)).json() as { type: string }[];
  assert.equal(results.length, 10); assert.ok(results.every((row) => row.type === 'CITY'));
  await expectStatus(request('EMPLOYEE', '/locations?keyword=x'), 400);
  const inactiveLocation = randomUUID(); locations.push(inactiveLocation);
  await admin`insert into public.locations(id,name,type,is_active) values (${inactiveLocation},'WP3 Inactive','OTHER',false)`;
  assert.equal((await (await expectStatus(request('EMPLOYEE', '/locations?keyword=Inactive&type=OTHER'), 200)).json() as unknown[]).length, 1);
  const today = businessDate(), weekStart = businessWeekStart();
  const createdTRF = await (await expectStatus(request('EMPLOYEE', '/trfs', 'POST', {
    employeeId: owner, travelPurpose: 'TRAINING', startDate: today, endDate: today, purposeRemarks: 'API fixture', lateSubmissionReason: 'Integration fixture',
    travelArrangements: [{ id: 'route-1', travelType: 'TRAVEL_IN', arrangementType: 'BY_SITE_SERVICE',
      transportation: 'CAR', travelDate: '2000-01-01', fromLocation: 'A', toLocation: 'B', specialArrangement: false }],
  }), 201)).json() as { id: string };
  trfs.push(createdTRF.id);
  const start = new Date(today), end = new Date(today); start.setUTCDate(start.getUTCDate()-1); end.setUTCDate(end.getUTCDate()+1);
  for (const [employeeId, department, status] of [[owner,'HRMD','GA_PROCESSED'],[colleague,'HRMD','GA_PROCESSED'],[other,'Survey','GA_PROCESSED'],[other,' hrmd ','GA_PROCESSED'],[colleague,'HRMD','SUBMITTED']]) {
    const id = randomUUID(); trfs.push(id);
    const travel = [{ travelType: 'TRAVEL_IN', travelDate: weekStart }, { travelType: 'TRAVEL_IN', travelDate: weekStart }, { travelType: 'TRAVEL_OUT', travelDate: weekStart }];
    await admin`insert into public.trfs(id,trf_number,employee_id,department,status,travel_purpose,start_date,end_date,purpose_remarks,travel_arrangements)
      values (${id},${'WP3-' + id},${employeeId!},${department!},${status!},'TRAINING',${start.toISOString().slice(0,10)},${end.toISOString().slice(0,10)},'Test',${JSON.stringify(travel)}::jsonb)`;
  }
  for (const role of USER_ROLES) {
    const total = role === 'EMPLOYEE' ? 1 : role === 'ADMIN_DEPT' || role === 'HOD' ? 3 : 4;
    const stats = await (await expectStatus(request(role, '/dashboard/stats?userId=' + managed.user.id), 200)).json();
    assert.deepEqual(stats, { totalTravelIn: total, totalTravelOut: total, siteEntry: 0, onSiteActive: 0, daysInSite: 0 },'TRFs do not prove physical presence');
    const weekly = await (await expectStatus(request(role, '/dashboard/weekly?weekStart=' + weekStart), 200)).json() as { travelIn: number; travelOut: number }[];
    const weeklyTotal = role === 'EMPLOYEE' ? 1 : role === 'ADMIN_DEPT' || role === 'HOD' ? 4 : 5;
    assert.equal(weekly[0]?.travelIn, weeklyTotal); assert.equal(weekly[0]?.travelOut, weeklyTotal);
    assert.ok(weekly.slice(1).every((row) => row.travelIn === 0 && row.travelOut === 0));
    // D5: room occupancy endpoint was removed.
    await expectStatus(request(role, '/dashboard/rooms'), 404);
  }
  await expectStatus(request('EMPLOYEE', '/dashboard/weekly?weekStart=2026-02-30'), 400);
  const login = () => app.request('/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: body.username, password: managed.temporaryPassword }) });
  const loginResponse = await expectStatus(login(), 200);
  const cookie = loginResponse.headers.get('Set-Cookie')?.split(';')[0]; assert.ok(cookie);
  // A temporary password only allows changing it; every other endpoint refuses the session.
  await expectStatus(app.request('/notifications', { headers: { Cookie: cookie } }), 403);
  await expectStatus(request('SUPER_ADMIN', '/users/' + managed.user.id + '/deactivate', 'POST'), 200);
  await expectStatus(app.request('/notifications', { headers: { Cookie: cookie } }), 401);
  await expectStatus(login(), 401);
  await expectStatus(request('SUPER_ADMIN', '/users/' + managed.user.id + '/enable', 'POST'), 200);
  await expectStatus(app.request('/notifications', { headers: { Cookie: cookie } }), 401);
  const raced = await Promise.all([login(), request('SUPER_ADMIN', '/users/' + managed.user.id + '/deactivate', 'POST')]);
  assert.ok([200,401].includes(raced[0]!.status)); assert.equal(raced[1]!.status, 200); checks += 2;
  const [liveSessions] = await admin`select count(*)::int as total from public.app_sessions where user_id=${managed.user.id} and revoked_at is null`;
  assert.equal(liveSessions?.total, 0);
  const [presencePattern]=await admin`insert into public.roster_patterns(code,name,site_weeks,leave_weeks) values ('8:2','Presence fixture',8,2) returning id`;
  for (const [employeeId,status,daysAgo] of [[owner,'ON_SITE',3],[colleague,'TRAVEL_OUT_PENDING',2],[other,'ON_SITE',5]] as const) {
    const [assignment]=await admin`insert into public.employee_roster_assignments(employee_id,roster_pattern_id,effective_from,source_type,source_reference)
      values (${employeeId},${presencePattern!.id},${today}::date-10,'INITIAL_IMPORT',${'PRESENCE:'+employeeId}) returning id`;
    await admin`insert into public.employee_site_cycles(employee_id,roster_assignment_id,cycle_number,planned_site_in,planned_site_out,
      planned_leave_start,planned_leave_end,actual_site_in,actual_site_out,status,source_type,source_reference)
      values (${employeeId},${assignment!.id},1,${today}::date-10,${today}::date+46,${today}::date+46,${today}::date+59,
        ${today}::date-${daysAgo}::int,null,${status},'BASELINE_MANIFEST',${'PRESENCE:'+employeeId})`;
  }
  for (const role of USER_ROLES) {
    const actual=await (await expectStatus(request(role,'/dashboard/stats'),200)).json() as {onSiteActive:number;daysInSite:number};
    const scoped=role==='ADMIN_DEPT'||role==='HOD';
    assert.equal(actual.onSiteActive,role==='EMPLOYEE'?1:scoped?2:3); assert.equal(actual.daysInSite,role==='EMPLOYEE'?3:scoped?5:10);
  }
  await admin`update public.employees set is_active=false where id=${other}`;
  assert.equal((await (await expectStatus(request('HR','/dashboard/stats'),200)).json() as {onSiteActive:number}).onSiteActive,2);
  await admin`update public.employees set is_active=true where id=${other}`;
  await admin`update public.employee_site_cycles set actual_site_out=${today}::date,status='ON_LEAVE' where employee_id=${other}`;
  assert.equal((await (await expectStatus(request('HR','/dashboard/stats'),200)).json() as {onSiteActive:number}).onSiteActive,2);
  // SUPER_ADMIN settings (0037): validity of temporary passwords, demo accounts, WhatsApp resend, role password reset.
  const settingsAdmin = roleUsers.get('SUPER_ADMIN')!;
  await expectStatus(request(null, '/settings'), 401);
  for (const role of USER_ROLES) {
    await expectStatus(request(role, '/settings'), role === 'SUPER_ADMIN' ? 200 : 403);
    if (role === 'SUPER_ADMIN') continue;
    await expectStatus(request(role, '/settings', 'PUT', { temporaryPasswordDays: 30 }), 403);
    await expectStatus(request(role, '/settings/demo-accounts', 'DELETE'), 403);
    await expectStatus(request(role, `/users/${managed.user.id}/reset-password`, 'POST'), 403);
  }
  for (const temporaryPasswordDays of [0, 31, 1.5, '7'])
    await expectStatus(request('SUPER_ADMIN', '/settings', 'PUT', { temporaryPasswordDays }), 400);
  const recoverable = await (await expectStatus(request('SUPER_ADMIN', '/users', 'POST', { ...body, username: randomUUID() }), 201)).json() as typeof managed;
  users.push(recoverable.user.id);
  const signIn = (username: string, password: string) => app.request('/auth/login', { method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const [recoverableName] = await admin`select username from users where id=${recoverable.user.id}`;
  await admin`update users set temporary_password_set_at=now()-interval '8 days' where id=${recoverable.user.id}`;
  await expectStatus(signIn(recoverableName!.username, recoverable.temporaryPassword), 403);
  const longer = await (await expectStatus(request('SUPER_ADMIN', '/settings', 'PUT', { temporaryPasswordDays: 14 }), 200)).json() as {
    temporaryPassword: { days: number; expired: number } };
  assert.equal(longer.temporaryPassword.days, 14); assert.equal(longer.temporaryPassword.expired, 0);
  await expectStatus(signIn(recoverableName!.username, recoverable.temporaryPassword), 200);
  const shorter = await (await expectStatus(request('SUPER_ADMIN', '/settings', 'PUT', { temporaryPasswordDays: 3 }), 200)).json() as typeof longer;
  assert.equal(shorter.temporaryPassword.expired, 1);
  assert.match(((await (await expectStatus(signIn(recoverableName!.username, recoverable.temporaryPassword), 403)).json()) as { message: string }).message, /selama 3 hari/);
  await expectStatus(request('SUPER_ADMIN', '/settings/temporary-passwords/renew', 'POST'), 200);
  await expectStatus(signIn(recoverableName!.username, recoverable.temporaryPassword), 200);
  await expectStatus(request('SUPER_ADMIN', '/settings', 'PUT', { temporaryPasswordDays: 7 }), 200);

  const reset = await (await expectStatus(request('SUPER_ADMIN', `/users/${recoverable.user.id}/reset-password`, 'POST'), 200)).json() as { temporaryPassword: string };
  assert.notEqual(reset.temporaryPassword, recoverable.temporaryPassword);
  assert.equal((await admin`select count(*)::int as total from app_sessions where user_id=${recoverable.user.id} and revoked_at is null`)[0]!.total, 0);
  await expectStatus(signIn(recoverableName!.username, recoverable.temporaryPassword), 401);
  await expectStatus(signIn(recoverableName!.username, reset.temporaryPassword), 200);
  await expectStatus(request('SUPER_ADMIN', `/users/${settingsAdmin}/reset-password`, 'POST'), 409);
  await expectStatus(request('SUPER_ADMIN', `/users/${existingEmployeeUser}/reset-password`, 'POST'), 409);

  await expectStatus(request('SUPER_ADMIN', '/settings/demo-accounts', 'POST', { phone: '123', department: 'WP3 Dept' }), 400);
  await expectStatus(request('SUPER_ADMIN', '/settings/demo-accounts', 'POST', { phone: '081200000000', department: 'WP3 Hidden' }), 400);
  type DemoCredentials = { credentials: { username: string; role: string; temporaryPassword: string }[] };
  const [realBefore] = await admin`select (select count(*)::int from users) as users,(select count(*)::int from employees) as employees`;
  const createDemo = async () => (await (await expectStatus(request('SUPER_ADMIN', '/settings/demo-accounts', 'POST',
    { phone: '081200000000', department: 'wp3 dept' }), 201)).json() as DemoCredentials).credentials;
  const demo = await createDemo();
  const demoRows = await admin`select id,username,role,department,account_employee_id from users where is_demo order by username`;
  users.push(...demoRows.map((row) => String(row.id))); employees.push(String(demoRows[0]!.account_employee_id));
  assert.deepEqual(demoRows.map((row) => row.username), ['demo.admindept', 'demo.employee', 'demo.ga', 'demo.hod', 'demo.hr', 'demo.pm']);
  assert.equal(demoRows.find((row) => row.role === 'HOD')!.department, 'WP3 Dept');
  assert.equal(new Set(demo.map((row) => row.temporaryPassword)).size, 6, 'demo passwords are random, not the employee ID');
  const demoHr = demoRows.find((row) => row.role === 'HR')!;
  await expectStatus(signIn('demo.hr', demo.find((row) => row.role === 'HR')!.temporaryPassword), 200);
  await expectStatus(request('SUPER_ADMIN', '/users/' + demoHr.id, 'PUT', { role: 'SUPER_ADMIN' }), 409);
  // The runtime login can neither mark a real account as demo nor delete accounts itself.
  await assert.rejects(runtime`update public.users set is_demo=true where id=${settingsAdmin}`, /permission denied/);
  await assert.rejects(runtime`select * from public.delete_demo_accounts(${roleUsers.get('HR')!})`, /tidak diizinkan/);
  const covered = await (await expectStatus(request('SUPER_ADMIN', '/settings'), 200)).json() as { roles: { role: string; demo: number }[]; demo: { phone: string } };
  assert.ok(covered.roles.every((row) => row.demo === 1)); assert.equal(covered.demo.phone, '****0000');
  // One demo account approved a TRF: it must survive as inactive, the unused ones disappear.
  await admin`insert into status_history(trf_id,changed_by,changed_by_name,old_status,new_status) values (${createdTRF.id},${demoHr.id},'Demo','HOD_APPROVED','HR_APPROVED')`;
  assert.deepEqual(await (await expectStatus(request('SUPER_ADMIN', '/settings/demo-accounts', 'DELETE'), 200)).json(), { deleted: 5, deactivated: 1 });
  const kept = await admin`select id,is_active from users where is_demo`;
  assert.equal(kept.length, 1); assert.equal(kept[0]!.id, demoHr.id); assert.equal(kept[0]!.is_active, false);
  assert.equal((await admin`select count(*)::int as total from app_sessions where user_id=${demoHr.id} and revoked_at is null`)[0]!.total, 0);
  await expectStatus(signIn('demo.hr', demo.find((row) => row.role === 'HR')!.temporaryPassword), 401);
  // Creating them again reuses the kept account; without history everything can be removed.
  assert.equal((await createDemo()).length, 6);
  users.push(...(await admin`select id from users where is_demo`).map((row) => String(row.id)));
  assert.equal((await admin`select is_active from users where id=${demoHr.id}`)[0]!.is_active, true);
  await admin`delete from status_history where changed_by=${String(demoHr.id)}`;
  assert.deepEqual(await (await expectStatus(request('SUPER_ADMIN', '/settings/demo-accounts', 'DELETE'), 200)).json(), { deleted: 6, deactivated: 0 });
  const [realAfter] = await admin`select (select count(*)::int from users) as users,(select count(*)::int from employees) as employees`;
  assert.deepEqual(realAfter, realBefore, 'demo clean-up leaves every real account and employee in place');

  const queue = async (template: string, status: string, parts: string[]) => String((await admin`insert into notification_outbox
    (trf_id,recipient_phone,template_key,payload,status,attempts,last_error,delivered_parts) values (${template === 'PHONE_VERIFICATION' ? null : createdTRF.id},
    '081234567890',${template},'{}'::jsonb,${status},5,'Fixture',${parts}) returning id`)[0]!.id);
  const [failed, sent, waiting, code] = [await queue('TRF_STATUS_CHANGED', 'FAILED', ['text']), await queue('TRF_STATUS_CHANGED', 'SENT', ['text', 'ticket']),
    await queue('TRF_STATUS_CHANGED', 'PENDING', []), await queue('PHONE_VERIFICATION', 'SENT', [])];
  const sentList = await (await expectStatus(request('SUPER_ADMIN', '/settings/whatsapp'), 200)).json() as { id: string; phone: string }[];
  assert.equal(sentList[0]!.id, failed, 'failed messages come first'); assert.ok(sentList.every((row) => row.id !== code));
  assert.equal(sentList[0]!.phone, '****7890');
  await expectStatus(request('HR', `/settings/whatsapp/${failed}/resend`, 'POST'), 403);
  await expectStatus(request('SUPER_ADMIN', `/settings/whatsapp/${failed}/resend`, 'POST'), 200);
  await expectStatus(request('SUPER_ADMIN', `/settings/whatsapp/${failed}/resend`, 'POST'), 409);
  await expectStatus(request('SUPER_ADMIN', `/settings/whatsapp/${sent}/resend`, 'POST'), 200);
  await expectStatus(request('SUPER_ADMIN', `/settings/whatsapp/${waiting}/resend`, 'POST'), 409);
  await expectStatus(request('SUPER_ADMIN', `/settings/whatsapp/${code}/resend`, 'POST'), 404);
  const requeued = await admin`select id,status,attempts,delivered_parts from notification_outbox where id in ${admin([failed, sent])}`;
  assert.ok(requeued.every((row) => row.status === 'PENDING' && row.attempts === 0));
  assert.deepEqual(requeued.find((row) => row.id === failed)!.delivered_parts, ['text'], 'only undelivered parts are sent again');
  assert.deepEqual(requeued.find((row) => row.id === sent)!.delivered_parts, []);
  await admin`delete from notification_outbox where id in ${admin([failed, sent, waiting, code])}`;
  const settingsAudit = await admin`select entity,action,before_data,after_data from admin_audit where entity in ('SETTING','OUTBOX') and actor_user_id=${settingsAdmin}`;
  assert.equal(settingsAudit.length, 6); assert.ok(!JSON.stringify(settingsAudit).includes('argon2'));
  const adminId = roleUsers.get('SUPER_ADMIN')!;
  const [auditBefore] = await admin`select count(*)::int as total from public.admin_audit where entity_id=${adminId}`;
  await expectStatus(request('SUPER_ADMIN', '/users/' + adminId + '/deactivate', 'POST'), 409);
  await expectStatus(request('SUPER_ADMIN', '/users/' + adminId, 'DELETE'), 409);
  await expectStatus(request('SUPER_ADMIN', '/users/' + adminId, 'PUT', { role: 'HR' }), 409);
  const inactiveIdentity = await employee('HRMD');
  const [inactiveEmployee] = await admin`update public.employees set is_active=false where id=${inactiveIdentity} returning employee_code`;
  await expectStatus(request('SUPER_ADMIN', '/users/' + adminId, 'PUT', { username: `${inactiveEmployee!.employee_code}.super_admin` }), 409);
  const [unchangedIdentity] = await admin`select username from public.users where id=${adminId}`;
  assert.equal(unchangedIdentity?.username, adminId, 'rejected identity patch is rolled back');
  const [adminAfter] = await admin`select role,is_active from public.users where id=${adminId}`;
  assert.equal(adminAfter?.role, 'SUPER_ADMIN'); assert.equal(adminAfter?.is_active, true);
  const [auditAfter] = await admin`select count(*)::int as total from public.admin_audit where entity_id=${adminId}`;
  assert.equal(auditAfter?.total, auditBefore?.total, 'rejected mutations write no success audit');
  await expectStatus(request('SUPER_ADMIN', '/users'), 200,);

  const linkedAdminEmployee = await employee('HRMD');
  await admin`update public.users set employee_id=${linkedAdminEmployee} where id=${adminId}`;
  await expectStatus(request('HR', '/employees/' + linkedAdminEmployee, 'DELETE'), 409);
  const [linkedAfter] = await admin`select is_active from public.employees where id=${linkedAdminEmployee}`;
  assert.equal(linkedAfter?.is_active, true);
  await admin`update public.users set employee_id=null where id=${adminId}`;

  const secondAdmin = randomUUID();
  await admin`insert into public.users(id,username,email,role,is_active,must_change_password)
    values (${secondAdmin},${secondAdmin},${secondAdmin + '@example.invalid'},'SUPER_ADMIN',true,false)`;
  users.push(secondAdmin);
  const service = createUsersService(runtime!);
  const actor = { id: adminId, role: 'SUPER_ADMIN' as const, department: null, employeeId: null,
    username: adminId, displayName: 'WP3 Admin' };
  const concurrent = await Promise.allSettled([
    service.active(actor, adminId, false), service.active(actor, secondAdmin, false),
  ]);
  assert.equal(concurrent.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(concurrent.filter((result) => result.status === 'rejected' && result.reason?.status === 409).length, 1);
  const [remainingAdmin] = await admin`select count(*)::int as total from public.users where role='SUPER_ADMIN' and is_active=true`;
  assert.equal(remainingAdmin?.total, 1, 'concurrent deactivations retain an active admin');
  console.log(`WP3 native PostgreSQL integration passed: ${checks} HTTP assertions; seven-role endpoint matrix, one-time credentials, session revocation, private notifications and scoped dashboard.`);
} finally {
  if (trfs.length) await admin`delete from public.trfs where id in ${admin(trfs)}`;
  if (users.length) {
    await admin`delete from public.employee_management_audit where actor_user_id in ${admin(users)}`;
    await admin`delete from public.app_login_attempts where user_id in ${admin(users)}`;
    await admin`delete from public.users where id in ${admin(users)}`;
  }
  if (employees.length) {
    await admin`delete from public.employee_site_cycles where employee_id in ${admin(employees)}`;
    await admin`delete from public.employee_roster_assignments where employee_id in ${admin(employees)}`;
    await admin`delete from public.employees where id in ${admin(employees)}`;
  }
  if (hotels.length) await admin`delete from public.hotels where id in ${admin(hotels)}`;
  if (references.length) await admin`delete from public.reference_master where id in ${admin(references)}`;
  if (locations.length) await admin`delete from public.locations where id in ${admin(locations)}`;
  await runtime?.end(); await admin.end();
}
