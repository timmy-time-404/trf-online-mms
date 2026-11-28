import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import { openDatabase } from './connection.ts';

/**
 * Prepares an empty, freshly migrated database for production (deploy/golive-reset.sh):
 * the official roster patterns (D14) and the first SUPER_ADMIN, who must change the
 * temporary password at first login. Everything else (departments, employees, hotels,
 * locations) is entered by HR/GA through the app.
 *
 * The password goes to a 0600 file created exclusively, never to stdout: container
 * output ends up in journald.
 */
const username = process.env.BOOTSTRAP_ADMIN_USERNAME ?? 'superadmin';
const email = process.env.BOOTSTRAP_ADMIN_EMAIL ?? '';
const outputPath = resolve(process.env.BOOTSTRAP_CREDENTIALS_FILE ?? '/run/seed/superadmin-credentials.json');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Set BOOTSTRAP_ADMIN_EMAIL to the first SUPER_ADMIN email.');

const ROSTER_PATTERNS = [4, 5, 6, 8, 10]; // D14: site weeks, always 2 weeks of leave

const db = openDatabase();
try {
  const password = randomBytes(18).toString('base64url');
  const passwordHash = await hash(password);
  await db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(174231, 4)`;
    const [counts] = await tx`select (select count(*) from public.users) + (select count(*) from public.employees)
      + (select count(*) from public.trfs) as total`;
    if (Number(counts?.total) !== 0) throw new Error('Bootstrap requires an empty database; run it only after golive-reset.');
    for (const weeks of ROSTER_PATTERNS) await tx`insert into public.roster_patterns(code,name,site_weeks,leave_weeks)
      values (${`${weeks}:2`},${`${weeks} minggu site / 2 minggu cuti`},${weeks},2) on conflict (code) do nothing`;
    await tx`insert into public.users(username,email,role,is_active,must_change_password,password_hash)
      values (${username},${email},'SUPER_ADMIN',true,true,${passwordHash})`;
    // Inside the transaction: if the file cannot be written, no account without a known password is left.
    await writeFile(outputPath, JSON.stringify({ username, temporaryPassword: password,
      note: 'Login once, change the password, then delete this file.' }, null, 2), { flag: 'wx', mode: 0o600 });
  });
  console.log(`Production bootstrap done: roster patterns and SUPER_ADMIN "${username}". Credentials in ${outputPath}.`);
} catch (error) {
  console.error('Production bootstrap failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
} finally {
  await db.end();
}
