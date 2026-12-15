import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { resolve } from 'node:path';
import { USER_ROLES, addDays, businessDate } from '@trf/shared';
import { openDatabase } from '../../db/connection.ts';
import { createApp } from '../../app.ts';

// Explicitly disposable native PostgreSQL database; never run against the shared app DB.
const admin = openDatabase();
const origin = 'https://meong-mms.org';
let runtime: ReturnType<typeof postgres> | undefined;
const createdUsers: string[] = [];
const createdEmployees: string[] = [];
const createdTRFs: string[] = [];
let checks = 0;
try {
  const [name] = await admin`select current_database() as name`;
  assert.ok(name);
  assert.ok(name?.name.endsWith('_test'), 'Integration database name must end with _test');
  await migrate(drizzle(admin), { migrationsFolder: resolve(process.env.DB_MIGRATIONS_DIR ?? '../../db/migrations') });
  const password = randomBytes(32).toString('hex');
  const [exists] = await admin`select 1 from pg_roles where rolname='trf_wp1_test_runtime'`;
  await admin.unsafe(`${exists ? 'ALTER' : 'CREATE'} ROLE trf_wp1_test_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}'`);
  await admin`grant trf_auth_runtime to trf_wp1_test_runtime`;
  runtime = postgres({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5432),
    database: name.name, username: 'trf_wp1_test_runtime', password, max: 4, prepare: false });
  const app = createApp(runtime, origin);
  const employeeA = randomUUID(), employeeB = randomUUID(), employeeC = randomUUID();
  for (const [id, department] of [[employeeA, ' HrMd '], [employeeB, 'hrmd'], [employeeC, 'Survey']]) {
    await admin`insert into public.employees(id,employee_code,employee_name,department)
      values (${id!},${randomUUID()},'WP1 integration employee',${department!})`;
    createdEmployees.push(id!);
  }
  const cookies = new Map<string, string>();
  const userIds = new Map<string, string>();
  const loginPassword = randomBytes(32).toString('base64url');
  const passwordHash = await hash(loginPassword);
  for (const role of USER_ROLES) {
    const id = randomUUID();
    await admin`insert into public.users(id,username,email,role,department,employee_id,password_hash,is_active,must_change_password)
      values (${id},${id},${id + '@example.invalid'},${role},' HRMD ',${role === 'EMPLOYEE' ? employeeA : null},${passwordHash},true,false)`;
    if (role === 'EMPLOYEE') await admin`update public.employees set user_id=${id} where id=${employeeA}`;
    createdUsers.push(id); userIds.set(role, id);
    const login = await app.request('/auth/login', { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: id, password: loginPassword }),
    });
    assert.equal(login.status, 200, `${role} login failed`); checks++;
    const cookie = login.headers.get('Set-Cookie')?.split(';')[0];
    assert.ok(cookie);
    assert.ok(cookie.startsWith('__Host-trf-session='));
    cookies.set(role, cookie);
  }
  // D13: legacy regression requests carry the version they read before mutation.
  const request = async (role: string | null, path: string, method = 'GET', body?: unknown) => {
    const id=path.split('/')[1]; const version=id && /^[0-9a-f-]{36}$/.test(id) ? (await admin`select version from public.trfs where id=${id}`)[0]?.version ?? 0 : 0;
    return app.request('/trfs' + path, {
    method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(role ? { Cookie: cookies.get(role)! } : {}), 'If-Match': `"${version}"` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }); };
  const expectStatus = async (promise: Promise<Response>, status: number) => {
    const response = await promise;
    assert.equal(response.status, status, `${checks}: expected HTTP ${status}, received ${response.status}`);
    checks++; return response;
  };
  await expectStatus(request(null, ''), 401);
  for (const employeeId of [employeeA, employeeB, employeeC]) {
    const id = randomUUID();
    await admin`insert into public.trfs(id,trf_number,employee_id,department,travel_purpose,start_date,end_date,purpose_remarks,status)
      select ${id},${'WP1-' + id},id,department,'TRAINING','2026-12-01','2026-12-02','Training','DRAFT' from public.employees where id=${employeeId}`;
    createdTRFs.push(id);
  }
  for (const role of USER_ROLES) {
    const response = await expectStatus(request(role, ''), 200);
    const rows = await response.json() as { id: string; employeeId: string; startDate: string }[];
    const actual = rows.filter((r) => createdTRFs.includes(r.id));
    const expected = role === 'EMPLOYEE' ? createdTRFs.slice(0, 1) : ['ADMIN_DEPT', 'HOD'].includes(role) ? createdTRFs.slice(0, 2) : createdTRFs;
    assert.deepEqual(actual.map((r) => r.id).sort(), [...expected].sort());
    assert.ok(actual.every((row) => row.startDate === '2026-12-01'));
  }
  await expectStatus(request('EMPLOYEE', '/' + createdTRFs[2]), 404);
  await admin`update public.users set employee_id=null where id=${userIds.get('EMPLOYEE')!}`;
  const fallback = await (await expectStatus(request('EMPLOYEE', ''), 200)).json() as { id: string }[];
  assert.deepEqual(fallback.map((row) => row.id), [createdTRFs[0]]);
  await admin`update public.users set employee_id=${employeeA} where id=${userIds.get('EMPLOYEE')!}`;
  await admin`update public.users set department=' ' where id=${userIds.get('HOD')!}`;
  assert.deepEqual(await (await expectStatus(request('HOD', ''), 200)).json(), []);
  await admin`update public.users set department=' HRMD ' where id=${userIds.get('HOD')!}`;
  await expectStatus(request('EMPLOYEE', '/context'), 200);
  // Q4: finished TRFs older than 12 months are hidden by default; ones still in progress never are.
  const oldDone = randomUUID(), oldOpen = randomUUID();
  for (const [id, status] of [[oldDone, 'GA_PROCESSED'], [oldOpen, 'SUBMITTED']] as const) {
    await admin`insert into public.trfs(id,trf_number,employee_id,department,travel_purpose,start_date,end_date,purpose_remarks,status,created_at)
      select ${id},${'WP1-' + id},id,department,'TRAINING','2024-12-01','2024-12-02','Training',${status},now()-interval '2 years'
      from public.employees where id=${employeeA}`;
    createdTRFs.push(id);
  }
  const listIds = async (query: string) => ((await (await expectStatus(request('HR', query), 200)).json()) as { id: string }[]).map((r) => r.id);
  const recent = await listIds('');
  assert.ok(!recent.includes(oldDone) && recent.includes(oldOpen), 'default hides old finished TRFs only');
  const everything = await listIds('?from=all');
  assert.ok(everything.includes(oldDone) && everything.includes(oldOpen), 'from=all returns every TRF');
  assert.ok((await listIds('?from=2020-01-01')).includes(oldDone), 'an explicit date reaches further back');
  await expectStatus(request('HR', '?from=yesterday'), 400);
  await expectStatus(request('HOD', '/not-an-id'), 400);
  // D8: preserve the legacy fixture dates with a late submission reason.
  const input = { lateSubmissionReason: 'Integration fixture', employeeId: employeeA, department: 'spoofed', travelPurpose: 'TRAINING', startDate: '2026-12-01', endDate: '2026-12-02', purposeRemarks: 'Training', travelArrangements: [] };
  await expectStatus(request('SUPER_ADMIN','','POST',{...input,draft:true,createdByUserId:userIds.get('HR')}),400);
  const adminDraft=await (await expectStatus(request('SUPER_ADMIN','','POST',{...input,draft:true}),201)).json() as {id:string;createdByUserId:string};
  createdTRFs.push(adminDraft.id);
  assert.equal(adminDraft.createdByUserId,userIds.get('SUPER_ADMIN'));
  const otherAdminId=randomUUID(),otherAdminToken=randomBytes(32).toString('base64url');createdUsers.push(otherAdminId);
  await admin`insert into public.users(id,username,email,role,is_active,must_change_password)
    values (${otherAdminId},${otherAdminId},'other-admin@example.invalid','SUPER_ADMIN',true,false)`;
  await admin`insert into public.app_sessions(user_id,token_hash,expires_at) values
    (${otherAdminId},${createHash('sha256').update(otherAdminToken).digest('hex')},now()+interval '30 minutes')`;
  cookies.set('OTHER_ADMIN','__Host-trf-session='+otherAdminToken);
  await expectStatus(request('OTHER_ADMIN','/'+adminDraft.id,'PUT',{purposeRemarks:'Another admin'}),403);
  await expectStatus(request('OTHER_ADMIN','/'+adminDraft.id,'DELETE'),403);
  await expectStatus(request('SUPER_ADMIN','/'+adminDraft.id,'PUT',{purposeRemarks:'Admin assisted draft'}),200);
  await expectStatus(request('EMPLOYEE','/'+adminDraft.id,'PUT',{purposeRemarks:'Owner keeps control'}),200);
  await expectStatus(request('SUPER_ADMIN','/'+adminDraft.id+'/submit','POST',{}),403);
  await expectStatus(request('SUPER_ADMIN','/'+adminDraft.id+'/cancel','POST',{remarks:'Not an owner action'}),403);
  await expectStatus(request('SUPER_ADMIN','/'+createdTRFs[0],'PUT',{purposeRemarks:'Foreign draft'}),403);
  await expectStatus(request('HR','/'+adminDraft.id,'PUT',{purposeRemarks:'Wrong role'}),403);
  await expectStatus(request('SUPER_ADMIN','/'+adminDraft.id,'DELETE'),200);
  const [draftAudit]=await admin`select actor_user_id,action from public.admin_audit where entity='TRF' and entity_id=${adminDraft.id} and action='DELETE'`;
  assert.equal(draftAudit?.actor_user_id,userIds.get('SUPER_ADMIN'));assert.equal(draftAudit?.action,'DELETE');
  assert.equal((await admin`select actor_user_id from public.admin_audit where entity='TRF' and entity_id=${adminDraft.id} and action='UPDATE'`)[0]?.actor_user_id,
    userIds.get('SUPER_ADMIN'),'admin edit audit survives draft deletion');
  const handedOver=await (await expectStatus(request('SUPER_ADMIN','','POST',{...input,draft:true}),201)).json() as {id:string};
  createdTRFs.push(handedOver.id);
  await expectStatus(request('EMPLOYEE','/'+handedOver.id+'/submit','POST',{}),200);
  await expectStatus(request('SUPER_ADMIN','/'+handedOver.id,'PUT',{purposeRemarks:'No longer draft'}),403);
  await expectStatus(request('SUPER_ADMIN','/'+handedOver.id,'DELETE'),403);
  const near = { ...input, startDate:addDays(businessDate(),5), endDate:addDays(businessDate(),6), lateSubmissionReason:undefined };
  await expectStatus(request('EMPLOYEE','','POST',near),400);
  const boundary = await (await expectStatus(request('EMPLOYEE','','POST',{...near,
    startDate:addDays(businessDate(),14),endDate:addDays(businessDate(),15)}),201)).json() as {id:string};
  createdTRFs.push(boundary.id);
  const nearDraft = await (await expectStatus(request('EMPLOYEE','','POST',{...near,draft:true}),201)).json() as {id:string};
  createdTRFs.push(nearDraft.id);
  await expectStatus(request('EMPLOYEE','/' + nearDraft.id + '/resubmit','POST',{}),400);
  await expectStatus(request('EMPLOYEE','/' + nearDraft.id,'PUT',{lateSubmissionReason:'Urgent request'}),200);
  await expectStatus(request('EMPLOYEE','/' + nearDraft.id + '/resubmit','POST',{}),200);
  const created = await (await expectStatus(request('EMPLOYEE', '', 'POST', input), 201)).json() as { id: string; status: string; trfNumber: string; department: string };
  createdTRFs.push(created.id);
  assert.equal(created.status, 'SUBMITTED'); assert.equal(created.department, ' HrMd ');
  assert.match(created.trfNumber, /^TRF-/);
  const [history] = await admin`select * from public.status_history where trf_id=${created.id}`;
  assert.equal(history?.changed_by, userIds.get('EMPLOYEE'));
  for (const role of ['ADMIN_DEPT', 'HOD', 'HR', 'PM', 'GA']) await expectStatus(request(role, '', 'POST', input), 403);
  const superCreated = await (await expectStatus(request('SUPER_ADMIN', '', 'POST', { ...input, employeeId: employeeC }), 201)).json() as { id: string };
  createdTRFs.push(superCreated.id);
  await expectStatus(request('EMPLOYEE', '', 'POST', { ...input, employeeId: employeeC }), 403);
  // Database M5: the same Idempotency-Key creates one TRF, even for two concurrent submits.
  const keyed = async (key: string) => app.request('/trfs', { method: 'POST', body: JSON.stringify(input),
    headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookies.get('EMPLOYEE')!, 'If-Match': '"0"', 'Idempotency-Key': key } });
  const key = randomUUID();
  const pair = await Promise.all([keyed(key), keyed(key)]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 201], 'one create, one replay');
  const [one, two] = await Promise.all(pair.map((r) => r.json() as Promise<{ id: string }>));
  assert.equal(one!.id, two!.id, 'replay returns the same TRF');
  createdTRFs.push(one!.id);
  const [keyedCount] = await admin`select count(*)::int as total from public.trfs where idempotency_key=${key}`;
  assert.equal(keyedCount?.total, 1);
  await expectStatus(keyed(key), 200);
  await expectStatus(keyed('not-a-uuid'), 400);
  checks += 2;
  // Database M4: the runtime role cannot delete a submitted TRF, even bypassing the API.
  await assert.rejects(runtime`delete from public.trfs where id=${created.id}`, /Hanya draft TRF/);
  checks++;
  // Q1/Q2: lead time report reads status_history and is limited to HR, PM and SUPER_ADMIN.
  const report = async (role: string, query = '') => app.request('/reports/lead-time' + query, { headers: { Cookie: cookies.get(role)! } });
  for (const role of ['EMPLOYEE', 'ADMIN_DEPT', 'HOD', 'GA']) await expectStatus(report(role), 403);
  const leadTimes = await (await expectStatus(report('HR'), 200)).json() as { items: { id: string; outcome: string; stages: Record<string, number> }[] };
  const mine = leadTimes.items.find((item) => item.id === created.id);
  assert.equal(mine?.outcome, 'OPEN', 'a submitted TRF is still open');
  assert.equal(typeof mine?.stages.ADMIN_DEPT, 'number');
  await expectStatus(report('PM', '?from=2026-12-31&to=2026-01-01'), 400);
  // Runtime readiness must reject a missing business grant while liveness stays up.
  await expectStatus(Promise.resolve(app.request('/health')), 200);
  await expectStatus(Promise.resolve(app.request('/health/ready')), 200);
  await admin`revoke select on public.trfs from trf_auth_runtime`;
  try {
    await expectStatus(Promise.resolve(app.request('/health/ready')), 503);
    await expectStatus(Promise.resolve(app.request('/health')), 200);
  } finally {
    await admin`grant select on public.trfs to trf_auth_runtime`;
  }
  await expectStatus(Promise.resolve(app.request('/health/ready')), 200);
  for (const invalid of [
    { purposeRemarks: ' ' }, { startDate: '2026-02-30' }, { endDate: '2026-11-30' },
    { travelPurpose: '["UNKNOWN"]' }, { purposeEntries: [] }, { status: 'PM_APPROVED' },
  ]) await expectStatus(request('EMPLOYEE', '', 'POST', { ...input, ...invalid }), 400);
  await expectStatus(request('EMPLOYEE', '/' + created.id, 'PUT', input), 409);
  await expectStatus(request('EMPLOYEE', '/' + created.id + '/resubmit', 'POST', input), 409);
  await expectStatus(request('EMPLOYEE', '/' + created.id, 'DELETE'), 409);
  const draftId = createdTRFs[0]!;
  await expectStatus(request('EMPLOYEE', '/' + createdTRFs[1], 'PUT', input), 403);
  await expectStatus(request('GA', '/' + draftId, 'PUT', input), 403);
  await expectStatus(request('EMPLOYEE', '/' + draftId, 'PUT', { purposeRemarks: 'Updated' }), 200);
  await expectStatus(request('EMPLOYEE', '/' + draftId, 'PUT', { employeeId: employeeC }), 403);
  await expectStatus(request('EMPLOYEE', '/' + draftId + '/resubmit', 'POST', input), 200);
  await admin`update public.trfs set status='NEEDS_REVISION' where id=${draftId}`;
  await expectStatus(request('EMPLOYEE', '/' + draftId, 'PUT', { purposeRemarks: 'Revision saved' }), 200);
  await expectStatus(request('EMPLOYEE', '/' + draftId, 'DELETE'), 409);
  const raced = await Promise.all([request('EMPLOYEE', '/' + draftId + '/resubmit', 'POST', input), request('EMPLOYEE', '/' + draftId + '/resubmit', 'POST', input)]);
  assert.deepEqual(raced.map((r) => r.status).sort(), [200, 409]); checks += 2;
  const [resubmission] = await admin`select count(*) as total from public.status_history where trf_id=${draftId} and old_status='NEEDS_REVISION' and new_status='SUBMITTED'`;
  assert.equal(Number(resubmission?.total), 1);
  await expectStatus(request('EMPLOYEE', '/' + createdTRFs[2], 'DELETE'), 403);
  // D9: deletion belongs to the owner, even when another role sees the draft.
  await expectStatus(request('HOD', '/' + createdTRFs[1], 'DELETE'), 403);
  await expectStatus(request('HOD', '/' + createdTRFs[1]), 200);
  // Cancellation metadata is sourced from the single matching history event, after detail visibility.
  const cancelled = await (await expectStatus(request('EMPLOYEE', '/' + created.id + '/cancel', 'POST',
    { remarks: 'WP1 cancellation reason' }), 200)).json() as { cancellation?: { reason: string; actorName: string; cancelledAt: string } };
  assert.equal(cancelled.cancellation?.reason, 'WP1 cancellation reason');
  assert.ok(cancelled.cancellation?.cancelledAt);
  for (const role of ['EMPLOYEE', 'HOD', 'HR', 'PM', 'GA', 'SUPER_ADMIN']) {
    const detail = await (await expectStatus(request(role, '/' + created.id), 200)).json() as typeof cancelled;
    assert.equal(detail.cancellation?.reason, 'WP1 cancellation reason');
    assert.equal(detail.cancellation?.actorName, cancelled.cancellation?.actorName);
    assert.equal(detail.cancellation?.cancelledAt, cancelled.cancellation?.cancelledAt);
    checks += 3;
  }
  await expectStatus(request('EMPLOYEE', '/' + createdTRFs[2]), 404);
  await admin`update public.trfs set status='CANCELLED' where id=${createdTRFs[1]!}`;
  const legacyCancellation = await (await expectStatus(request('HOD', '/' + createdTRFs[1]), 200)).json() as { cancellation: unknown };
  assert.equal(legacyCancellation.cancellation, null);
  checks += 2;
  // A failed history insert must also roll back the newly created request.
  await admin`revoke insert on public.status_history from trf_auth_runtime`;
  try {
    const [before] = await admin`select count(*) as total from public.trfs`;
    await expectStatus(request('EMPLOYEE', '', 'POST', input), 500);
    const [after] = await admin`select count(*) as total from public.trfs`;
    assert.equal(before?.total, after?.total);
  } finally { await admin`grant insert on public.status_history to trf_auth_runtime`; }
  const employeeUser = userIds.get('EMPLOYEE')!;
  await admin`update public.users set is_active=false where id=${employeeUser}`;
  await expectStatus(request('EMPLOYEE', ''), 401);
  await admin`update public.users set is_active=true where id=${employeeUser}`;
  for (const condition of ['expired', 'revoked', 'absolute']) {
    const token = randomBytes(32).toString('base64url');
    await admin`insert into public.app_sessions(user_id,token_hash,created_at,expires_at,revoked_at,revoke_reason)
      values (${employeeUser},${createHash('sha256').update(token).digest('hex')},
        ${new Date(Date.now()-(condition === 'absolute' ? 13 : 2)*3600000).toISOString()}::timestamptz,
        ${new Date(Date.now()+(condition === 'expired' ? -1 : 1)*3600000).toISOString()}::timestamptz,
        ${condition === 'revoked' ? new Date().toISOString() : null}::timestamptz,${condition === 'revoked' ? 'TEST' : null})`;
    cookies.set('EMPLOYEE', '__Host-trf-session=' + token);
    await expectStatus(request('EMPLOYEE', ''), 401);
  }
  console.log(`WP1 native PostgreSQL integration passed: ${checks} HTTP assertions, seven-role visibility, atomic history rollback and concurrent resubmit.`);
} finally {
  // Fixture identifiers belong exclusively to this invocation.
  if (createdTRFs.length) await admin`delete from public.trfs where id in ${admin(createdTRFs)}`;
  if (createdUsers.length) {
    await admin`delete from public.app_login_attempts where user_id in ${admin(createdUsers)}`;
    await admin`delete from public.users where id in ${admin(createdUsers)}`;
  }
  if (createdEmployees.length) await admin`delete from public.employees where id in ${admin(createdEmployees)}`;
  await runtime?.end();
  await admin.end();
}
