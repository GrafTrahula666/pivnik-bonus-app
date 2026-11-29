import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {acquireSyntheticGitHubReadback,decodeSyntheticFixtureZip} from '../scripts/synthetic-staging-github-readback.mjs';

const repo='GrafTrahula666/pivnik-bonus-app',root='https://api.github.com/repos/'+repo+'/';
const repoId=1304466389, branch='ci/p0-release-gate-integration-20261115';
const head='a'.repeat(40),base='b'.repeat(40),merge='c'.repeat(40),tree='d'.repeat(40);
const target={projectId:'5efb3052-fd66-4a98-a779-cddca688151a',environmentId:'c4f17805-4b95-4602-b119-75fa14190784',serviceId:'97569d66-6716-47fd-9a52-53a6b264d237'};
const hash=b=>createHash('sha256').update(b).digest('hex');
const crc=b=>{let v=0xffffffff;for(const x of b){v^=x;for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);}return (v^0xffffffff)>>>0;};
function zipOf(entries,deflate=true,descriptor=true){
  const blocks=[],central=[];let offset=0;
  for(const [name,bytes] of entries){
    const n=Buffer.from(name),packed=deflate?deflateRawSync(bytes):bytes;
    const h=Buffer.alloc(30),c=Buffer.alloc(46),d=Buffer.alloc(descriptor?16:0),flags=descriptor?8:0,method=deflate?8:0;
    h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(flags,6);h.writeUInt16LE(method,8);h.writeUInt16LE(n.length,26);
    if(!descriptor){h.writeUInt32LE(crc(bytes),14);h.writeUInt32LE(packed.length,18);h.writeUInt32LE(bytes.length,22);}
    else{d.writeUInt32LE(0x08074b50);d.writeUInt32LE(crc(bytes),4);d.writeUInt32LE(packed.length,8);d.writeUInt32LE(bytes.length,12);}
    c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(flags,8);c.writeUInt16LE(method,10);
    c.writeUInt32LE(crc(bytes),16);c.writeUInt32LE(packed.length,20);c.writeUInt32LE(bytes.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
    blocks.push(h,n,packed,d);central.push(c,n);offset+=h.length+n.length+packed.length+d.length;
  }
  const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...blocks,cd,end]);
}
const required=['Verify release materialization is idempotent','Check JavaScript syntax','Run automated tests','Run Business tests with Vitest','Audit Business dependencies','Audit production dependencies','Verify package contents','Build and verify static VK bundle','Upload VK fixture bundle verification evidence','Upload VK fixture bundle bytes (not for publication)'];
const skipped=['Verify effective main branch rules before production release','Verify existing production secrets without changing them','Deploy exact commit and verify both production services','Upload production dispatch recovery journal','Probe production documents and public endpoints','Verify separate Telegram and VK production accounts','Verify signed Telegram and VK production sessions'];
const done={status:'completed',conclusion:'success'};
function fixture(){
  const identity={id:repoId,full_name:repo};
  const p={number:496,state:'open',draft:true,head:{sha:head,ref:branch,repo:identity},base:{sha:base,ref:'main',repo:identity},merge_commit_sha:merge};
  const run=(id,workflow_id,path)=>({...done,id,workflow_id,path,run_attempt:1,check_suite_id:id+100,event:'pull_request',head_sha:head,head_branch:branch,repository:identity,head_repository:identity,pull_requests:[{number:496}]});
  const release=run(11,326635394,'.github/workflows/release-gate.yml'),synthetic=run(12,434476590,'.github/workflows/synthetic-staging-gate.yml');
  const job=(id,r,name,steps)=>({...done,id,run_id:r.id,run_attempt:1,head_sha:head,name,check_run_url:root+'check-runs/'+id,steps});
  const pass=name=>({...done,name});
  const j1=job(21,release,'Syntax, tests and dependency audit',[...required.map(pass),...skipped.map(name=>({name,status:'completed',conclusion:'skipped'}))]);
  const j2=job(22,synthetic,'Verify live CI evidence and emit synthetic-only fixture',['Verify exact PR SHA, release run, attempt, job and check','Upload harmless SHA-bound fixture'].map(pass));
  const check=(j,r)=>({...done,id:j.id,head_sha:head,app:{id:15368},check_suite:{id:r.check_suite_id}});
  const checks=[check(j1,release),check(j2,synthetic)];
  const f={headSha:head,baseSha:base,mergeSha:merge,treeSha:tree,fixtureOnly:true,deploymentAuthorized:false,liveRailwayVerified:false,repository:repo,pr:496,releaseRunId:11,releaseRunAttempt:1,releaseJobId:21,checkRunId:21,fixtureRunId:'12',fixtureRunAttempt:'1',negativeControlsPassed:6,targetLabelOnly:target};
  const raw=Buffer.from(JSON.stringify(f)),archive=zipOf([['fixture.json',raw],['SHA256SUMS',Buffer.from(hash(raw)+'  fixture.json\n')]]);
  const a={id:31,name:'synthetic-staging-fixture-12-1-'+head,expired:false,size_in_bytes:archive.length,digest:'sha256:'+hash(archive),workflow_run:{id:12,repository_id:repoId,head_repository_id:repoId,head_branch:branch,head_sha:head}};
  const wrap=(key,values)=>({total_count:values.length,[key]:values});
  const responses=new Map([
    ['pulls/496',p],['git/ref/heads/main',{ref:'refs/heads/main',object:{sha:base}}],
    ['git/commits/'+head,{sha:head,tree:{sha:tree}}],['git/commits/'+merge,{sha:merge,tree:{sha:tree},parents:[{sha:base},{sha:head}]}],
    ['actions/workflows/326635394/runs',wrap('workflow_runs',[release])],['actions/workflows/434476590/runs',wrap('workflow_runs',[synthetic])],
    ['actions/runs/11/attempts/1/jobs',wrap('jobs',[j1])],['actions/runs/12/attempts/1/jobs',wrap('jobs',[j2])],
    ['commits/'+head+'/check-runs',wrap('check_runs',checks)],['actions/runs/12/artifacts',wrap('artifacts',[a])]
  ]);
  const readers={getJson:async url=>{assert.ok(url.startsWith(root));return structuredClone(responses.get(url.slice(root.length).split('?')[0]));},downloadArchive:async url=>{assert.equal(url,root+'actions/artifacts/31/zip');return archive;}};
  return {readers,responses,p,release,synthetic,j1,j2,checks,a,archive,raw};
}
test('GitHub readback yields non-authorizing claim evidence from exact two workflows',async()=>{
  const x=fixture(),r=await acquireSyntheticGitHubReadback(x.readers,head);
  assert.deepEqual(r.raw,x.raw);assert.equal(r.evidence.fixtureSha256,hash(x.raw));assert.equal(r.evidence.artifactId,31);assert.equal(r.evidence.requiredStepsVerified,10);assert.equal(r.evidence.productionStepsSkipped,7);assert.equal(r.deploymentAuthorized,false);
});
test('rejects foreign PR, merge tree mismatch and incomplete or duplicate runs',async()=>{
  for(const mutate of [x=>x.p.head.repo={id:1,full_name:repo},x=>x.responses.get('git/commits/'+merge).tree.sha=base,x=>x.responses.get('actions/workflows/326635394/runs').total_count=2,x=>{const r=x.responses.get('actions/workflows/326635394/runs');r.workflow_runs.push(r.workflow_runs[0]);r.total_count=2;}]){
    const x=fixture();mutate(x);await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
  }
});
test('rejects failed run, wrong app, wrong attempt and missing or skipped required steps',async()=>{
  for(const mutate of [x=>x.release.conclusion='failure',x=>x.checks[0].app.id=1,x=>x.j1.run_attempt=2,x=>x.j1.steps[0].conclusion='skipped',x=>x.j1.steps.pop(),x=>x.j2.steps[1].conclusion='skipped']){
    const x=fixture();mutate(x);await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
  }
});
test('rejects expired, foreign, altered or reissued artifact',async()=>{
  for(const mutate of [x=>x.a.expired=true,x=>x.a.workflow_run.head_sha=base,x=>x.a.digest='sha256:'+'0'.repeat(64),x=>{x.readers.downloadArchive=async()=>{x.a.id=32;return x.archive;};}]){
    const x=fixture();mutate(x);await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
  }
});
test('ZIP decoder verifies stored and deflated entries and rejects unexpected layout',()=>{
  const x=fixture(),sum=Buffer.from(hash(x.raw)+'  fixture.json\n');
  assert.deepEqual(decodeSyntheticFixtureZip(zipOf([['fixture.json',x.raw],['SHA256SUMS',sum]],false,false)),x.raw);
  assert.deepEqual(decodeSyntheticFixtureZip(x.archive),x.raw);
  for(const z of [zipOf([['../fixture.json',x.raw],['SHA256SUMS',sum]]),zipOf([['fixture.json',x.raw],['SHA256SUMS',Buffer.from('bad')]]),zipOf([['fixture.json',x.raw],['fixture.json',x.raw]]),x.archive.subarray(0,-1)]){
    assert.throws(()=>decodeSyntheticFixtureZip(z),/blocked/);
  }
});
test('rejects changes during readback and sanitizes transport errors',async()=>{
  const x=fixture(),read=x.readers.getJson;let count=0;
  x.readers.getJson=async url=>{if(url.endsWith('pulls/496')&&++count===2)x.p.head.sha=base;return read(url);};
  await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
  const y=fixture();y.readers.getJson=async()=>{throw new Error('private token');};
  await assert.rejects(acquireSyntheticGitHubReadback(y.readers,head),e=>/provider read failed/.test(e.message)&&!e.message.includes('private token'));
});
