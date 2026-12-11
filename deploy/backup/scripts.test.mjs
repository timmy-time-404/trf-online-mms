import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

test('backup and restore scripts fail closed when document verification fails', async () => {
  const root=await mkdtemp(join(tmpdir(),'trf-backup-scripts-'));
  const posix=(path)=>path.replaceAll('\\','/');
  const repo=posix(resolve('.')),workspace=posix(root),bin=workspace+'/bin',log=workspace+'/calls.log';
  try {
    await mkdir(bin); await mkdir(root+'/stage');
    await writeFile(bin+'/docker', `#!/bin/sh
printf 'docker %s\\n' "$*" >> "$TEST_LOG"
case "$*" in
  'volume inspect '*) echo /documents ;;
  'inspect '*) echo test-image ;;
  *'pg_dump '*) echo 'disposable dump' ;;
  *'pg_restore '*) cat >/dev/null ;;
  'run --rm '*)
    [ "\${FAIL_VERIFY:-0}" != 1 ] || exit 9
    ;;
  *'jsonb_agg'*) echo '[]' ;;
  *'psql '*) echo '0 0 0 26' ;;
  *'ps -q '*) echo test-container ;;
esac
`,{mode:0o755});
    await writeFile(bin+'/restic', `#!/bin/sh
printf 'restic %s\\n' "$*" >> "$TEST_LOG"
if [ "$1" = restore ]; then
  while [ "$1" != --target ]; do shift; done
  shift
  mkdir -p "$1/var/backups/trf" "$1/documents"
  printf 'restored dump' > "$1/var/backups/trf/trf.dump"
fi
`,{mode:0o755});
    await writeFile(bin+'/flock', '#!/bin/sh\nexit 0\n',{mode:0o755});
    const prepare=async(name)=>{
      const source=(await readFile('deploy/backup/'+name,'utf8')).replaceAll('\r\n','\n')
        .replace('. /etc/trf-backup/env',': # no credentials in disposable test')
        .replace('ROOT=/opt/trf-dev/foundation',`ROOT='${repo}'`)
        .replace('STAGE=/var/backups/trf',`STAGE='${workspace}/stage'`)
        .replace('/var/tmp/trf-restore.XXXXXX',workspace+'/restore.XXXXXX');
      const path=workspace+'/'+name;await writeFile(path,source);return path;
    };
    const backup=await prepare('trf-backup.sh'),restore=await prepare('trf-restore-test.sh');
    const bash=process.env.TRF_TEST_BASH || 'bash';
    const run=(script,extra={})=>spawnSync(bash,['-c',`export PATH="$(cd '${bin}' && pwd):$PATH"; sh '${script}'`],{
      encoding:'utf8',timeout:20000,env:{...process.env,TEST_LOG:log,...extra},
    });
    let result=run(backup);assert.equal(result.status,0,result.stderr);
    let calls=await readFile(log,'utf8');
    assert.ok(calls.indexOf('pg_dump') < calls.indexOf('restic backup'),calls);
    assert.ok(calls.includes('/documents'),calls);
    result=run(restore);assert.equal(result.status,0,result.stderr);
    calls=await readFile(log,'utf8');assert.ok(calls.includes('--include /documents'),calls);
    assert.ok(calls.includes('/verify-documents.mjs /restore/document-manifest.json /restore/documents'),calls);
    assert.ok(calls.includes('--network none --read-only'),calls);
    result=run(restore,{FAIL_VERIFY:'1'});assert.equal(result.status,9,result.stderr);
    assert.ok(!result.stdout.includes('Restore took'),result.stdout);
  } finally { await rm(root,{recursive:true,force:true}); }
});
