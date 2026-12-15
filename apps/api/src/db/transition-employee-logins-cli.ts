import { readFileSync } from 'node:fs';
import { openDatabase } from './connection.ts';
import { transitionEmployeeLogins, type LoginTransition } from './transition-employee-logins.ts';

const file = process.env.LOGIN_TRANSITION_IDS_FILE;
const actor = process.env.LOGIN_TRANSITION_ACTOR;
if (!file || !actor) throw new Error('Set LOGIN_TRANSITION_IDS_FILE dan LOGIN_TRANSITION_ACTOR secara eksplisit.');
const codes = readFileSync(file,'utf8').split(/\r?\n/).map(code => code.trim()).filter(Boolean);
const apply = process.env.LOGIN_TRANSITION_APPLY==='1';
const expectedDigest = process.env.LOGIN_TRANSITION_EXPECTED_SHA256;
if (apply && !/^[a-f0-9]{64}$/.test(expectedDigest ?? '')) throw new Error('Apply memerlukan digest preview yang sudah ditinjau.');
class PreviewRollback extends Error {}
const db = openDatabase();
let plan: LoginTransition | undefined;
try {
  await db.begin(async tx => {
    await tx`set local lock_timeout='5s'`;
    await tx`set local statement_timeout='30s'`;
    plan = await transitionEmployeeLogins(tx,actor,codes,{host:process.env.DB_HOST!,port:Number(process.env.DB_PORT ?? 5432)});
    if (apply && plan.digest!==expectedDigest) throw new Error('Preview berubah. Buat dan tinjau preview baru sebelum apply.');
    if (!apply) throw new PreviewRollback();
  });
  console.log(JSON.stringify({applied:true,...plan}));
} catch (error) {
  if (error instanceof PreviewRollback) console.log(JSON.stringify({applied:false,...plan}));
  else {
    console.error('Transisi dibatalkan; tidak ada perubahan yang dikonfirmasi.',error instanceof Error ? error.message : 'Unknown error');
    process.exitCode=1;
  }
} finally { await db.end(); }
