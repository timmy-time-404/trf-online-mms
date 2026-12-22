import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const linuxOnly = { skip: process.platform === 'win32' ? 'Requires POSIX timeout, flock and sha256sum' : false };
const run = (script, env, input) => spawnSync('sh', [script], { env: { ...process.env, ...env }, input, encoding: 'utf8', timeout: 15000 });

test('upload times out and retries only the transfer, then succeeds once', linuxOnly, async () => {
  const root = await mkdtemp(join(tmpdir(), 'trf-upload-'));
  try {
    const bin = join(root, 'bin'); await mkdir(bin);
    const archive = join(root, 'release.tar.gz');
    await writeFile(archive, 'disposable archive');
    const checksum = createHash('sha256').update('disposable archive').digest('hex');
    const count = join(root, 'calls');
    await writeFile(join(bin, 'ssh'), '#!/bin/sh\necho call >> "$TEST_CALLS"\ncat >/dev/null\nsleep "${TEST_SSH_SLEEP:-0}"\n', { mode: 0o755 });
    const env = { PATH: `${bin}:${process.env.PATH}`, TEST_CALLS: count, DEPLOY_HOST: 'test.invalid',
      DEPLOY_SSH_IDENTITY: join(root, 'fake-key'), UPLOAD_TIMEOUT_SECONDS: '1', UPLOAD_RETRY_DELAY_SECONDS: '0' };
    let result = spawnSync('sh', ['deploy/upload-release.sh', archive, 'v-test', checksum], {
      env: { ...process.env, ...env, TEST_SSH_SLEEP: '5' }, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /after 5 attempts/);
    assert.equal((await readFile(count, 'utf8')).trim().split('\n').length, 5);
    await writeFile(count, '');
    result = spawnSync('sh', ['deploy/upload-release.sh', archive, 'v-test', checksum], {
      env: { ...process.env, ...env, TEST_SSH_SLEEP: '0' }, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await readFile(count, 'utf8')).trim().split('\n').length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

// Copy of ci-entry.sh that works inside a temporary directory, with a fake release.sh.
async function entryIn(root, releaseBody) {
  const incoming = join(root, 'incoming'); await mkdir(incoming);
  const envFile = join(root, '.env'); await writeFile(envFile, 'RELEASE_TAG=v-old\n');
  const release = join(root, 'release.sh'); await writeFile(release, releaseBody);
  const entry = join(root, 'ci-entry.sh');
  await writeFile(entry, (await readFile('deploy/ci-entry.sh', 'utf8')).replaceAll('/opt/trf-dev/backups/incoming', incoming)
    .replaceAll('/opt/trf-dev/foundation/deploy/.env', envFile).replaceAll('/opt/trf-dev/foundation/deploy/release.sh', release));
  return { entry, incoming, env: { TEST_CALLS: join(root, 'calls'), TEST_ENV_FILE: envFile } };
}
const bytes = 'complete disposable archive';
const checksum = createHash('sha256').update(bytes).digest('hex');

test('a stalled upload releases the lock for the next attempt', linuxOnly, async () => {
  const root = await mkdtemp(join(tmpdir(), 'trf-stall-'));
  try {
    const { entry, incoming, env } = await entryIn(root, 'exit 0\n');
    const upload = { ...env, TRF_UPLOAD_SECONDS: '1', TRF_LOCK_SECONDS: '3', SSH_ORIGINAL_COMMAND: `upload v-test ${checksum}` };
    // stdin stays open without data, like a client that vanished.
    const stalled = spawn('sh', [entry], { env: { ...process.env, ...upload }, stdio: ['pipe', 'ignore', 'ignore'] });
    const stalledExit = once(stalled, 'exit');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const retry = run(entry, upload, bytes);
    assert.equal(retry.status, 0, retry.stderr);
    assert.equal((await stalledExit)[0], 1);
    assert.deepEqual((await readdir(incoming)).sort(), ['.lock', `v-test-${checksum}.tar.gz`]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a release survives a dropped connection and the repeated call only reports it', linuxOnly, async () => {
  const root = await mkdtemp(join(tmpdir(), 'trf-drop-'));
  try {
    const { entry, env } = await entryIn(root, 'echo started; sleep 2; echo "$2" >> "$TEST_CALLS"; printf "RELEASE_TAG=%s\\n" "$2" > "$TEST_ENV_FILE"\n');
    assert.equal(run(entry, { ...env, SSH_ORIGINAL_COMMAND: `upload v-test ${checksum}` }, bytes).status, 0);
    const release = { ...env, SSH_ORIGINAL_COMMAND: `release v-test ${checksum}` };
    const dropped = spawn('sh', [entry], { env: { ...process.env, ...release }, stdio: ['ignore', 'pipe', 'pipe'] });
    dropped.stdout.destroy(); dropped.stderr.destroy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const repeated = run(entry, release, '');
    assert.equal(repeated.status, 0, repeated.stderr);
    assert.match(repeated.stdout, /already active/);
    assert.equal(await readFile(env.TEST_CALLS, 'utf8'), 'v-test\n');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a failed release is reported again, not repeated, until a new upload', linuxOnly, async () => {
  const root = await mkdtemp(join(tmpdir(), 'trf-failed-'));
  try {
    const { entry, env } = await entryIn(root, 'echo "$2" >> "$TEST_CALLS"; echo "migration broke" >&2; exit 3\n');
    const upload = { ...env, SSH_ORIGINAL_COMMAND: `upload v-test ${checksum}` };
    const release = { ...env, SSH_ORIGINAL_COMMAND: `release v-test ${checksum}` };
    assert.equal(run(entry, upload, bytes).status, 0);
    const first = run(entry, release, '');
    assert.equal(first.status, 3); assert.match(first.stdout, /migration broke/);
    const repeated = run(entry, release, '');
    assert.equal(repeated.status, 1); assert.match(repeated.stdout, /migration broke/);
    assert.equal(await readFile(env.TEST_CALLS, 'utf8'), 'v-test\n');
    assert.equal(run(entry, upload, bytes).status, 0);
    assert.equal(run(entry, release, '').status, 3);
    assert.equal(await readFile(env.TEST_CALLS, 'utf8'), 'v-test\nv-test\n');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('run-remote retries a failed connection but never a failed command', linuxOnly, async () => {
  const root = await mkdtemp(join(tmpdir(), 'trf-remote-'));
  try {
    const bin = join(root, 'bin'); await mkdir(bin);
    const calls = join(root, 'calls');
    await writeFile(join(bin, 'ssh'), '#!/bin/sh\necho call >> "$TEST_CALLS"\n[ "$(wc -l < "$TEST_CALLS")" -gt "$TEST_DROPS" ] || exit 255\nexit "$TEST_STATUS"\n', { mode: 0o755 });
    for (const [drops, status, expected, count] of [[2, 0, 0, 3], [0, 1, 1, 1], [9, 0, 255, 5]]) {
      await writeFile(calls, '');
      const result = spawnSync('sh', ['deploy/run-remote.sh', 'release v-test'], { encoding: 'utf8', timeout: 15000,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_CALLS: calls, TEST_DROPS: `${drops}`, TEST_STATUS: `${status}`,
          DEPLOY_HOST: 'test.invalid', DEPLOY_SSH_IDENTITY: 'unused', REMOTE_RETRY_DELAY_SECONDS: '0' } });
      assert.equal(result.status, expected, result.stderr);
      assert.equal((await readFile(calls, 'utf8')).trim().split('\n').length, count);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('interrupted archive is removed and a repeated release tag runs once', linuxOnly, async () => {
  const root = await mkdtemp(join(tmpdir(), 'trf-ci-entry-'));
  try {
    const incoming = join(root, 'incoming'); await mkdir(incoming);
    const envFile = join(root, '.env'); await writeFile(envFile, 'RELEASE_TAG=v-old\n');
    const calls = join(root, 'release-calls');
    const release = join(root, 'release.sh');
    await writeFile(release, '#!/bin/sh\necho "$*" >> "$TEST_CALLS"\nprintf "RELEASE_TAG=%s\\n" "$2" > "$TEST_ENV_FILE"\n');
    const entry = join(root, 'ci-entry.sh');
    const source = await readFile('deploy/ci-entry.sh', 'utf8');
    await writeFile(entry, source.replaceAll('/opt/trf-dev/backups/incoming', incoming)
      .replaceAll('/opt/trf-dev/foundation/deploy/.env', envFile)
      .replaceAll('/opt/trf-dev/foundation/deploy/release.sh', release));
    const bytes = 'complete disposable archive';
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const env = { TEST_CALLS: calls, TEST_ENV_FILE: envFile };
    let result = run(entry, { ...env, SSH_ORIGINAL_COMMAND: `upload v-test ${checksum}` }, 'partial archive');
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /checksum mismatch/);
    assert.deepEqual((await readdir(incoming)).filter((name) => name !== '.lock'), []);
    result = run(entry, { ...env, SSH_ORIGINAL_COMMAND: `upload v-test ${checksum}` }, bytes);
    assert.equal(result.status, 0, result.stderr);
    result = run(entry, { ...env, SSH_ORIGINAL_COMMAND: `release v-test ${checksum}` }, '');
    assert.equal(result.status, 0, result.stderr);
    result = run(entry, { ...env, SSH_ORIGINAL_COMMAND: `release v-test ${checksum}` }, '');
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await readFile(calls, 'utf8')).trim().split('\n').length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});
