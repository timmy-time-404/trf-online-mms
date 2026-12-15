import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function config(files) {
  const result=spawnSync('docker',['compose','--profile','tools',...files.flatMap(file=>['-f',file]),'config','--format','json'],{
    encoding:'utf8',timeout:20000,
    env:{...process.env,RELEASE_TAG:'ci-config-test',APP_DOMAIN:'example.invalid',WA_MODE:'all',PHONE_VERIFICATION:'required'},
  });
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout).services;
}
test('production keeps its mode and required phone verification configuration',()=>{
  const services=config(['deploy/compose.yaml','deploy/compose.auth.yaml']);
  assert.equal(services.api.environment.NODE_ENV,'production');
  assert.equal(services.api.environment.PHONE_VERIFICATION,'required');
  assert.equal(services.api.environment.WA_MODE,'all');
  assert.notEqual(services['db-tools'].environment.NODE_ENV,'test');
});
test('private CI foundation starts in test mode before database migration',()=>{
  const services=config(['deploy/compose.yaml','deploy/compose.ci.yaml']);
  assert.equal(services.api.environment.NODE_ENV,'test');
  assert.equal(services.api.environment.DB_HOST,undefined);
  assert.equal(services['db-tools'].environment.NODE_ENV,'test');
});
test('CI overrides API and database tools without enabling real phone delivery',()=>{
  const services=config(['deploy/compose.yaml','deploy/compose.auth.yaml','deploy/compose.ci.yaml']);
  assert.equal(services.api.environment.NODE_ENV,'test');
  assert.equal(services.api.environment.PHONE_VERIFICATION,'off');
  assert.equal(services.api.environment.WA_MODE,'allowlist');
  assert.equal(services['db-tools'].environment.NODE_ENV,'test');
  assert.equal(services.api.environment.DB_HOST,'db');
});
