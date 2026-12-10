import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, readdir, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSyntheticClaim, consumeSyntheticClaim } from '../scripts/synthetic-staging-claim.mjs';

const target = { projectId:'5efb3052-fd66-4a98-a779-cddca688151a',
  environmentId:'c4f17805-4b95-4602-b119-75fa14190784', serviceId:'97569d66-6716-47fd-9a52-53a6b264d237' };
function setup() {
  const f = { fixtureOnly:true, deploymentAuthorized:false, liveRailwayVerified:false,
    repository:'GrafTrahula666/pivnik-bonus-app', pr:496, targetLabelOnly:{...target},
    headSha:'a'.repeat(40), baseSha:'b'.repeat(40), mergeSha:'c'.repeat(40), treeSha:'d'.repeat(40),
    releaseRunId:101, releaseRunAttempt:1, releaseJobId:102, checkRunId:102,
    fixtureRunId:'103', fixtureRunAttempt:'1', negativeControlsPassed:6 };
  const id = '11f068a1-ef4a-4af9-adf3-da0a6d2621bf';
  const e = { ...f, target:{...target}, artifactId:104, observedAt:Date.now(),
    releaseConclusion:'success', fixtureConclusion:'success', requiredStepsVerified:20,
    productionStepsSkipped:9, checkAppId:15368, openDraft:true, artifactExpired:false,
    expectedDeploymentId:id, staging:{ image:'docker.io/nginxinc/nginx-unprivileged@sha256:ce7786ca8aeaa99d6633bc65346b2dca33b098d41a1b670dcf78bb8f1489eded',
      repo:null, branch:null, staged:null, serviceCount:1, state:'live', status:'SUCCESS',
      deploymentId:id, variableNames:['PORT'], sharedVariables:[], volumes:[], buckets:[],
      domains:[], tcpProxies:[], pendingWork:[] } };
  function bytes() { const raw=Buffer.from(JSON.stringify(f)); e.fixtureSha256=createHash('sha256').update(raw).digest('hex'); return raw; }
  return {f,e,bytes};
}
async function withJournal(fn) {
  const dir=await mkdtemp(join(tmpdir(),'synthetic-claim-'));
  try { await fn(dir); } finally { await rm(dir,{recursive:true,force:true}); }
}
test('valid fixture remains explicitly nonauthorizing',()=>{
  const {e,bytes}=setup(); assert.equal(validateSyntheticClaim(bytes(),e).deploymentAuthorized,false);
});
test('rejects altered bytes, forged permission, wrong target and stale SHA',()=>{
  const {f,e,bytes}=setup(); const raw=bytes();
  assert.throws(()=>validateSyntheticClaim(Buffer.concat([raw,Buffer.from(' ')]),e),/digest/);
  f.deploymentAuthorized=true; assert.throws(()=>validateSyntheticClaim(bytes(),e),/scope/);
  f.deploymentAuthorized=false; e.target.projectId='production'; assert.throws(()=>validateSyntheticClaim(bytes(),e),/scope/);
  e.target={...target}; e.headSha='e'.repeat(40); assert.throws(()=>validateSyntheticClaim(bytes(),e),/identity/);
});
test('rejects retried runs, wrong app, missing step and expired evidence',()=>{
  const {e,bytes}=setup(); const raw=bytes();
  for(const [key,value] of [['releaseRunAttempt',2],['fixtureRunAttempt','2'],['checkAppId',1],
    ['requiredStepsVerified',9],['requiredStepsVerified',10],['requiredStepsVerified',13],['requiredStepsVerified',14],['requiredStepsVerified',19],['requiredStepsVerified',21],['productionStepsSkipped',7],['productionStepsSkipped',8],['productionStepsSkipped',10],['artifactExpired',true],
    ['observedAt',Date.now()-31000]]) {
    assert.throws(()=>validateSyntheticClaim(raw,{...e,[key]:value}),/blocked/);
  }
});
test('rejects changed deployment and unsafe or missing isolation evidence',()=>{
  const {e,bytes}=setup(); const raw=bytes();
  for(const patch of [{deploymentId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'},{variableNames:['PORT','SECRET']},
    {domains:['public.invalid']},{staged:{}},{repo:'unexpected'},{pendingWork:undefined},{serviceCount:2}]) {
    assert.throws(()=>validateSyntheticClaim(raw,{...e,staging:{...e.staging,...patch}}),/isolation/);
  }
});
test('one winner under concurrent claims, persisted receipt, replay blocked',()=>withJournal(async dir=>{
  const {e,bytes}=setup(); const raw=bytes();
  const results=await Promise.allSettled(Array.from({length:12},()=>consumeSyntheticClaim(raw,e,dir)));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.filter(x=>x.status==='rejected'&&/already consumed/.test(x.reason.message)).length,11);
  const names=await readdir(dir); assert.equal(names.length,1);
  const receipt=JSON.parse(await readFile(join(dir,names[0]),'utf8'));
  assert.equal(receipt.state,'consumed-no-deploy'); assert.equal(receipt.deploymentAuthorized,false);
  await assert.rejects(consumeSyntheticClaim(raw,e,dir),/already consumed/);
}));
test('reissued artifact and newer attempts cannot reopen consumed head',()=>withJournal(async dir=>{
  const {f,e,bytes}=setup(); await consumeSyntheticClaim(bytes(),e,dir);
  f.fixtureRunId=e.fixtureRunId='999'; f.fixtureRunAttempt=e.fixtureRunAttempt='2'; e.artifactId=999;
  await assert.rejects(consumeSyntheticClaim(bytes(),e,dir),/already consumed/);
}));
test('private journal is mandatory; rejected evidence creates no receipt',()=>withJournal(async dir=>{
  const {e,bytes}=setup(); const raw=bytes();
  await assert.rejects(consumeSyntheticClaim(raw,{...e,artifactExpired:true},dir),/blocked/);
  assert.deepEqual(await readdir(dir),[]);
  await chmod(dir,0o755);
  await assert.rejects(consumeSyntheticClaim(raw,e,dir),/private owned journal/);
}));

test('strict fixture rejects ambiguous members and invalid UTF-8 before consuming a claim',()=>withJournal(async dir=>{
  const {e,bytes}=setup();
  const text=bytes().toString('utf8');
  const evidence=raw=>({...e,fixtureSha256:createHash('sha256').update(raw).digest('hex')});
  const valid=Buffer.from(text.replace('"deploymentAuthorized"','"deployment\\u0041uthorized"'));
  assert.equal(validateSyntheticClaim(valid,evidence(valid)).deploymentAuthorized,false);
  const ambiguous=[
    Buffer.from(text.replace('"deploymentAuthorized":false','"deploymentAuthorized":true,"deploymentAuthorized":false')),
    Buffer.from(text.replace('"deploymentAuthorized":false','"deployment\\u0041uthorized":true,"deploymentAuthorized":false')),
    Buffer.from(text.replace('"projectId":','"projectId":"foreign", "projectId":')),
    Buffer.concat([Buffer.from(text.slice(0,-1)+',"unknown":"'),Buffer.from([0xff]),Buffer.from('"}')])
  ];
  for(const raw of ambiguous){
    assert.throws(()=>validateSyntheticClaim(raw,evidence(raw)),/fixture (JSON|members)/);
    await assert.rejects(consumeSyntheticClaim(raw,evidence(raw),dir),/fixture (JSON|members)/);
  }
  assert.deepEqual(await readdir(dir),[]);
}));

test('strict JSON rejects numeric lexemes rounded to integer evidence', async()=>{
  const {parseSyntheticJson}=await import('../scripts/synthetic-staging-claim.mjs');
  const parse=s=>parseSyntheticJson(Buffer.from(s),16384);
  for(const token of ['496.0000000000000001','1.00000000000000001','15368.00000000000001',
    '1e-9999','-1e-9999','1e9999','9007199254740993','9007199254740991.1']) {
    assert.throws(()=>parse('{"id":'+token+'}'),/fixture number/,token);
  }
  for(const token of ['496','1.0','153680e-1','1.25','0e9999','-0.0','9007199254740991','1e-2']) {
    const raw='{"id":'+token+'}';
    assert.deepEqual(parse(raw),JSON.parse(raw),token);
  }
  assert.deepEqual(parse('{"label":"1e9999","id":1}'),{label:'1e9999',id:1});
  assert.throws(()=>parse('{"id":1,"id":1}'),/members/);
  const {e,bytes}=setup();
  const raw=Buffer.from(bytes().toString('utf8').replace('"releaseRunAttempt":1','"releaseRunAttempt":1.00000000000000001'));
  e.fixtureSha256=createHash('sha256').update(raw).digest('hex');
  assert.throws(()=>validateSyntheticClaim(raw,e),/fixture number/);
});
