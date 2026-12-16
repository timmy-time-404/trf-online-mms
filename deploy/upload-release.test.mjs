import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
    assert.match(result.stderr, /after 3 attempts/);
    assert.equal((await readFile(count, 'utf8')).trim().split('\n').length, 3);
    await writeFile(count, '');
    result = spawnSync('sh', ['deploy/upload-release.sh', archive, 'v-test', checksum], {
      env: { ...process.env, ...env, TEST_SSH_SLEEP: '0' }, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await readFile(count, 'utf8')).trim().split('\n').length, 1);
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
