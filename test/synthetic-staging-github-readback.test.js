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
  for(const [name,bytes,suffix] of entries){
    const n=Buffer.from(name),packed=deflate?Buffer.concat([deflateRawSync(bytes),suffix??Buffer.alloc(0)]):bytes;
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
const required=['Checkout repository','Set up Node.js','Install exact dependencies','Install exact Business dependencies','Materialize release sources','Verify materialized release state','Verify release materialization is idempotent','Validate complete runtime retirement audit evidence','Upload runtime retirement audit evidence','Verify uploaded runtime retirement artifact identity and bytes','Upload runtime retirement artifact binding evidence','Check JavaScript syntax','Run automated tests','Run Business tests with Vitest','Audit Business dependencies','Audit production dependencies','Verify package contents','Build and verify static VK bundle','Upload VK fixture bundle verification evidence','Upload VK fixture bundle bytes (not for publication)'];
const skipped=['Verify effective main branch rules before production release','Verify existing production secrets without changing them','Build and verify exact production VK artifact','Upload immutable production VK candidate','Deploy exact commit and verify both production services','Upload production dispatch recovery journal','Probe production documents and public endpoints','Verify separate Telegram and VK production accounts','Verify signed Telegram and VK production sessions'];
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
    ['actions/runs',wrap('workflow_runs',[run(13,431882577,'.github/workflows/dispatch-journal-fixture.yml'),release,synthetic])],
    ['actions/runs/11/attempts/1/jobs',wrap('jobs',[j1])],['actions/runs/12/attempts/1/jobs',wrap('jobs',[j2])],
    ['commits/'+head+'/check-runs',wrap('check_runs',checks)],['actions/runs/12/artifacts',wrap('artifacts',[a])]
  ]);
  const readers={getJson:async url=>{assert.ok(url.startsWith(root));return structuredClone(responses.get(url.slice(root.length).split('?')[0]));},downloadArchive:async url=>{assert.equal(url,root+'actions/artifacts/31/zip');return archive;}};
  return {readers,responses,p,release,synthetic,j1,j2,checks,a,archive,raw};
}
test('GitHub readback yields non-authorizing claim evidence from exact two workflows',async()=>{
  const x=fixture(),r=await acquireSyntheticGitHubReadback(x.readers,head);
  assert.deepEqual(r.raw,x.raw);assert.equal(r.evidence.fixtureSha256,hash(x.raw));assert.equal(r.evidence.artifactId,31);assert.equal(r.evidence.requiredStepsVerified,20);assert.equal(r.evidence.productionStepsSkipped,9);assert.equal(r.deploymentAuthorized,false);
});
test('rejects foreign PR, merge tree mismatch and incomplete or duplicate runs',async()=>{
  for(const mutate of [x=>x.p.head.repo={id:1,full_name:repo},x=>x.responses.get('git/commits/'+merge).tree.sha=base,x=>x.responses.get('actions/runs').total_count=4,x=>{const r=x.responses.get('actions/runs');r.workflow_runs.push({...x.release,id:99});r.total_count=4;}]){
    const x=fixture();mutate(x);await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
  }
});
test('repository-scoped workflow selection rejects foreign rows, duplicate IDs and missing required workflow',async()=>{
  for(const mutate of [
    rows=>{rows[0].head_sha=base;},
    rows=>{rows[0].head_branch='main';},
    rows=>{rows[0].event='workflow_dispatch';},
    rows=>{rows[0].repository={id:1,full_name:repo};},
    rows=>{rows[0].id=rows[1].id;},
    rows=>{rows[0].workflow_id=null;},
    rows=>{rows.pop();}
  ]){
    const x=fixture(),page=x.responses.get('actions/runs');
    mutate(page.workflow_runs);page.total_count=page.workflow_runs.length;
    await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
  }
  const x=fixture(),read=x.readers.getJson,queries=[];
  x.readers.getJson=async url=>{if(url.includes('/actions/runs?'))queries.push(url);return read(url);};
  await acquireSyntheticGitHubReadback(x.readers,head);
  assert.deepEqual(queries,Array(2).fill(root+'actions/runs?event=pull_request&head_sha='+head+'&branch='+branch+'&per_page=100'));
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

test('ZIP decoder rejects high-bit name aliases in matching local and central headers',()=>{
  const x=fixture(),sum=Buffer.from(hash(x.raw)+'  fixture.json\n');
  const alias=name=>{const bytes=Buffer.from(name);bytes[0]|=0x80;return bytes;};
  for(const entries of [
    [[alias('fixture.json'),x.raw],['SHA256SUMS',sum]],
    [['fixture.json',x.raw],[alias('SHA256SUMS'),sum]]
  ]){
    for(const [deflate,descriptor] of [[false,false],[true,true]]){
      const archive=zipOf(entries,deflate,descriptor);
      assert.throws(()=>decodeSyntheticFixtureZip(archive),/entry name or header/);
    }
  }
});
test('ZIP decoder rejects trailing bytes and concatenated streams inside deflated entries',()=>{
  const x=fixture(),sum=Buffer.from(hash(x.raw)+'  fixture.json\n');
  for(const descriptor of [false,true]){
    for(const deflate of [false,true]){
      assert.deepEqual(decodeSyntheticFixtureZip(zipOf([['fixture.json',x.raw],['SHA256SUMS',sum]],deflate,descriptor)),x.raw);
    }
    for(const name of ['fixture.json','SHA256SUMS']){
      for(const suffix of [Buffer.from([1,2,3]),deflateRawSync(Buffer.from('second'))]){
        const entries=[['fixture.json',x.raw],['SHA256SUMS',sum]].map(([n,b])=>[n,b,n===name?suffix:undefined]);
        assert.throws(()=>decodeSyntheticFixtureZip(zipOf(entries,true,descriptor)),/invalid deflate/);
      }
    }
  }
});
test('rejects changes during readback and sanitizes transport errors',async()=>{
  const x=fixture(),read=x.readers.getJson;let count=0;
  x.readers.getJson=async url=>{if(url.endsWith('pulls/496')&&++count===2)x.p.head.sha=base;return read(url);};
  await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
  const y=fixture();y.readers.getJson=async()=>{throw new Error('private token');};
  await assert.rejects(acquireSyntheticGitHubReadback(y.readers,head),e=>/provider read failed/.test(e.message)&&!e.message.includes('private token'));
});

test('rejects main ref drift after fixture archive download',async()=>{
  const x=fixture(),download=x.readers.downloadArchive,read=x.readers.getJson;
  let mainReads=0,downloads=0;
  x.readers.getJson=async url=>{
    if(url.endsWith('git/ref/heads/main'))++mainReads;
    return read(url);
  };
  x.readers.downloadArchive=async url=>{
    const archive=await download(url);
    assert.equal(mainReads,1);
    ++downloads;
    x.responses.get('git/ref/heads/main').object.sha='f'.repeat(40);
    return archive;
  };
  await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),
    /Synthetic GitHub readback blocked: PR or main changed/);
  assert.equal(downloads,1);
  assert.equal(mainReads,2);
});

test('rejects coherent PR base and main advancement after fixture download',async()=>{
  const x=fixture(),download=x.readers.downloadArchive;
  const newBase='f'.repeat(40),newMerge='e'.repeat(40);
  let downloads=0;
  x.readers.downloadArchive=async url=>{
    const archive=await download(url);
    ++downloads;
    x.p.base.sha=newBase;
    x.p.merge_commit_sha=newMerge;
    x.responses.get('git/ref/heads/main').object.sha=newBase;
    x.responses.set('git/commits/'+newMerge,{sha:newMerge,tree:{sha:tree},parents:[{sha:newBase},{sha:head}]});
    return archive;
  };
  await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),
    /Synthetic GitHub readback blocked: evidence changed during acquisition/);
  assert.equal(downloads,1);
});

import {acquireSyntheticCombinedReadback} from '../scripts/synthetic-staging-combined-readback.mjs';

// Reuse the exact existing Railway readback fixture shape in an isolated scope.
function combinedRailwayFixture() {
  const projectId='5efb3052-fd66-4a98-a779-cddca688151a';
  const environmentId='c4f17805-4b95-4602-b119-75fa14190784';
  const serviceId='97569d66-6716-47fd-9a52-53a6b264d237';
  const id='11f068a1-ef4a-4af9-adf3-da0a6d2621bf';
  const name='release-gate-synthetic-canary';
  const image='docker.io/nginxinc/nginx-unprivileged@sha256:ce7786ca8aeaa99d6633bc65346b2dca33b098d41a1b670dcf78bb8f1489eded';
  function setup() {
    const env={id:environmentId,name:'staging'};
    const deployment={id,status:'SUCCESS',url:null};
    const data={
      describeEnvironment:{project:{id:projectId},environment:{...env},region:null,staged:null,
        volumes:[],buckets:[],sharedVariableNames:[],services:[{id:serviceId,name,state:'live',
          stagedChangeCount:0,numReplicas:1,regions:['sfo'],cronSchedule:null,volumeMounts:[],
          source:{image,repo:null,branch:null},latestDeployment:{...deployment}}]},
      describeService:{environment:{...env},service:{id:serviceId,name,state:'live'},staged:null,
        stagedChanges:[],volumes:[],variableNames:['PORT'],domains:{serviceDomains:[],customDomains:[]},
        tcpProxies:[],config:{source:{image},deploy:{healthcheckPath:'/',healthcheckTimeout:60,multiRegionConfig:{sfo:{numReplicas:1}}}},
        latestDeployment:{...deployment}},
      environmentStatus:{environment:{...env},pendingWork:[],summary:{totalServices:1,servicesWithIssues:0},
        services:[{serviceId,serviceName:name,state:'online',hasIssues:false,hasVolume:false,isCronJob:false,
          activeDeployments:[{...deployment}],replicaStatus:{running:1,total:1,crashed:0},
          issues:{warningCount:0,criticalCount:0}}]},
      listDeployments:{deployments:[{...deployment,serviceId,environmentId,
        snapshotId:'97cfac59-b736-4832-a0d4-d677f6256471',regions:['sfo'],meta:{image}}]}
    };
    const calls=[];
    const readers=Object.fromEntries(Object.keys(data).map(k=>[k,async args=>{
      calls.push([k,args]); return structuredClone(data[k]);
    }]));
    return {data,readers,calls};
  }
  return { ...setup(), id };
}
function combinedInput(g=fixture(), r=combinedRailwayFixture()) {
  return { githubReaders:g.readers, railwayReaders:r.readers, expectedHead:head, expectedDeploymentId:r.id };
}
test('combined readback independently reacquires both providers and validates a nonauthorizing claim',async()=>{
  const g=fixture(),r=combinedRailwayFixture();
  let downloads=0;
  const download=g.readers.downloadArchive;
  g.readers.downloadArchive=async url=>{downloads++;return download(url);};
  const before=Date.now();
  const result=await acquireSyntheticCombinedReadback(combinedInput(g,r));
  assert.equal(downloads,2);
  assert.equal(r.calls.length,8);
  assert.deepEqual(result.raw,g.raw);
  assert.equal(result.claim.headSha,head);
  assert.equal(result.claim.priorDeploymentId,r.id);
  assert.equal(result.claim.deploymentAuthorized,false);
  assert.equal(result.deploymentAuthorized,false);
  assert.equal(result.snapshotId,r.data.listDeployments.deployments[0].snapshotId);
  assert.ok(result.evidence.observedAt>=before && result.evidence.observedAt<=result.verifiedAt);
});
test('combined readback rejects failed providers without leaking response contents',async()=>{
  for(const provider of ['github','railway']){
    const g=fixture(),r=combinedRailwayFixture();
    if(provider==='github')g.readers.getJson=async()=>{throw new Error('private token marker');};
    else r.readers.describeService=async()=>{throw new Error('private token marker');};
    await assert.rejects(acquireSyntheticCombinedReadback(combinedInput(g,r)),
      e=>/provider evidence rejected/.test(e.message)&&!e.message.includes('private token marker'));
  }
});
test('combined readback rejects a reissued but individually valid artifact in the second round',async()=>{
  const g=fixture(),r=combinedRailwayFixture();
  let prReads=0;
  const read=g.readers.getJson;
  g.readers.getJson=async url=>{
    if(url.endsWith('pulls/496')&&++prReads===3)g.a.id=32;
    return read(url);
  };
  g.readers.downloadArchive=async url=>{
    assert.ok(url===root+'actions/artifacts/31/zip'||url===root+'actions/artifacts/32/zip');
    return g.archive;
  };
  await assert.rejects(acquireSyntheticCombinedReadback(combinedInput(g,r)),/GitHub evidence changed between rounds/);
});
test('combined readback rejects changed Railway snapshot even with unchanged deployment ID',async()=>{
  const g=fixture(),r=combinedRailwayFixture();
  let calls=0;
  const read=r.readers.listDeployments;
  r.readers.listDeployments=async args=>{
    if(++calls===2)r.data.listDeployments.deployments[0].snapshotId='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    return read(args);
  };
  await assert.rejects(acquireSyntheticCombinedReadback(combinedInput(g,r)),/Railway evidence changed between rounds/);
});
test('combined readback rejects a second-round deployment or isolation change',async()=>{
  for(const change of [
    r=>r.data.describeService.variableNames.push('UNEXPECTED'),
    r=>r.data.listDeployments.deployments[0].id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
  ]){
    const g=fixture(),r=combinedRailwayFixture();
    let calls=0;
    const read=r.readers.describeService;
    r.readers.describeService=async args=>{if(++calls===2)change(r);return read(args);};
    await assert.rejects(acquireSyntheticCombinedReadback(combinedInput(g,r)),/provider evidence rejected/);
  }
});
test('combined readback keeps the oldest observation and rejects a total window over 30 seconds',async t=>{
  const g=fixture(),r=combinedRailwayFixture();
  let clock=Date.now();
  t.mock.method(Date,'now',()=>clock);
  const download=g.readers.downloadArchive;
  g.readers.downloadArchive=async url=>{clock+=16000;return download(url);};
  await assert.rejects(acquireSyntheticCombinedReadback(combinedInput(g,r)),/combined read window exceeded/);
});
test('combined readback rejects invalid expected identities before any provider reads',async()=>{
  const g=fixture(),r=combinedRailwayFixture();
  const input=combinedInput(g,r);
  let calls=0;
  g.readers.getJson=async()=>{calls++;throw new Error('unexpected');};
  await assert.rejects(acquireSyntheticCombinedReadback({...input,expectedHead:'main'}),/expected head and deployment ID/);
  await assert.rejects(acquireSyntheticCombinedReadback({...input,expectedDeploymentId:'production'}),/expected head and deployment ID/);
  assert.equal(calls,0);assert.equal(r.calls.length,0);
});

import {runSyntheticStagingReadback} from '../scripts/synthetic-staging-readback-runner.mjs';

function runnerFixture() {
  const g=fixture(),r=combinedRailwayFixture(), calls=[];
  const storage='productionresultssa1.blob.core.windows.net';
  const signedUrl='https://'+storage+'/fixture.zip?sig=fixture-only';
  const operations={
    describe_environment:'describeEnvironment', describe_service:'describeService',
    environment_status:'environmentStatus', list_deployments:'listDeployments'
  };
  const input={
    expectedHead:head, expectedDeploymentId:r.id, githubToken:'fixture-token',
    artifactHosts:[storage],
    githubFetch:async (url,options)=>{
      calls.push({url,method:options.method,authorization:options.headers.Authorization});
      assert.equal(options.method,'GET');
      assert.equal(options.redirect,'manual');
      if(url===signedUrl){
        assert.equal(options.headers.Authorization,undefined);
        return new Response(g.archive,{status:200});
      }
      assert.equal(options.headers.Authorization,'Bearer fixture-token');
      if(url===root+'actions/artifacts/31/zip'){
        return new Response(null,{status:302,headers:{location:signedUrl}});
      }
      return new Response(JSON.stringify(await g.readers.getJson(url)),{
        status:200,headers:{'content-type':'application/json'}
      });
    },
    railwayInvoke:async (operation,args)=>{
      assert.ok(Object.hasOwn(operations,operation));
      return r.readers[operations[operation]](args);
    }
  };
  return {g,r,calls,input,signedUrl};
}
test('in-process runner composes both actual transports and coordinator without deployment authority',async()=>{
  const x=runnerFixture(),result=await runSyntheticStagingReadback(x.input);
  assert.deepEqual(result.raw,x.g.raw);
  assert.equal(result.deploymentAuthorized,false);
  assert.equal(result.claim.deploymentAuthorized,false);
  assert.equal(x.r.calls.length,8);
  assert.equal(x.calls.filter(c=>c.url===x.signedUrl).length,2);
  assert.equal(x.calls.filter(c=>c.url===root+'actions/artifacts/31/zip').length,2);
  assert.ok(x.calls.every(c=>c.method==='GET'));
  assert.ok(x.calls.filter(c=>c.url===x.signedUrl).every(c=>c.authorization===undefined));
});
test('in-process runner blocks unapproved archive redirect and unsafe Railway state',async()=>{
  const x=runnerFixture();
  await assert.rejects(runSyntheticStagingReadback({...x.input,artifactHosts:[]}),/provider evidence rejected/);
  assert.equal(x.calls.filter(c=>c.url===x.signedUrl).length,0);
  const y=runnerFixture();
  y.r.data.describeService.variableNames.push('UNEXPECTED');
  await assert.rejects(runSyntheticStagingReadback(y.input),/provider evidence rejected/);
});
test('in-process runner rejects invalid expected identities without sending requests',async()=>{
  const x=runnerFixture();
  await assert.rejects(runSyntheticStagingReadback({...x.input,expectedHead:'main'}),/expected head and deployment ID/);
  assert.equal(x.calls.length,0);
  assert.equal(x.r.calls.length,0);
});

test('GitHub readback rejects duplicate fixture keys even with a matching ZIP digest and manifest',async()=>{
  for(const mutate of [
    s=>s.replace('"deploymentAuthorized":false','"deploymentAuthorized":true,"deploymentAuthorized":false'),
    s=>s.replace('"deploymentAuthorized":false','"deployment\\u0041uthorized":true,"deploymentAuthorized":false'),
    s=>s.replace('"projectId":','"projectId":"foreign","projectId":')
  ]){
    const x=fixture(),raw=Buffer.from(mutate(x.raw.toString('utf8')));
    assert.notDeepEqual(raw,x.raw);
    const archive=zipOf([['fixture.json',raw],['SHA256SUMS',Buffer.from(hash(raw)+'  fixture.json\n')]]);
    x.a.size_in_bytes=archive.length;x.a.digest='sha256:'+hash(archive);
    x.readers.downloadArchive=async()=>archive;
    await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/fixture JSON/);
  }
});

test('combined readback rejects command-free config drift with unchanged deployment and snapshot',async()=>{
  for(const change of [
    c=>c.deploy.ipv6EgressEnabled=true,
    c=>c.build.builder='NIXPACKS',
    c=>c.deploy.runtime='V1'
  ]){
    const g=fixture(),r=combinedRailwayFixture();
    const config=r.data.describeService.config;
    config.build={builder:'RAILPACK',buildEnvironment:'V3'};
    Object.assign(config.deploy,{ipv6EgressEnabled:false,runtime:'V2',
      multiRegionConfig:{sfo:{numReplicas:1}}});
    const read=r.readers.describeService;let count=0;
    r.readers.describeService=async args=>{if(++count===2)change(config);return read(args);};
    await assert.rejects(acquireSyntheticCombinedReadback(combinedInput(g,r)),
      /Railway evidence changed between rounds/);
  }
});
test('combined readback accepts stable command-free config without exposing it in the claim',async()=>{
  const g=fixture(),r=combinedRailwayFixture();
  const config=r.data.describeService.config;
  config.build={builder:'RAILPACK',buildEnvironment:'V3'};
  Object.assign(config.deploy,{ipv6EgressEnabled:false,runtime:'V2',
    multiRegionConfig:{sfo:{numReplicas:1}}});
  const read=r.readers.describeService;let count=0;
  r.readers.describeService=async args=>{
    if(++count===2)r.data.describeService.config=Object.fromEntries(Object.entries(config).reverse());
    return read(args);
  };
  const result=await acquireSyntheticCombinedReadback(combinedInput(g,r));
  assert.equal(result.deploymentAuthorized,false);
  assert.equal(Object.hasOwn(result,'configuration'),false);
  assert.equal(Object.hasOwn(result.evidence.staging,'configuration'),false);
  assert.equal(Object.hasOwn(result.claim,'configuration'),false);
});

for (const name of ["Build and verify exact production VK artifact","Upload immutable production VK candidate"]) {
  for (const mode of ['success','failure','missing','duplicate','in_progress']) {
    test('GitHub readback denies production VK step '+mode+': '+name, async()=>{
      const x=fixture();
      const i=x.j1.steps.findIndex(step=>step.name===name);
      assert.ok(i>=0);
      if(mode==='missing') x.j1.steps.splice(i,1);
      else if(mode==='duplicate') x.j1.steps.push({...x.j1.steps[i]});
      else if(mode==='in_progress') x.j1.steps[i].status=mode;
      else x.j1.steps[i].conclusion=mode;
      await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head), /missing or duplicate step|step conclusion/);
    });
  }
}

test('combined readback rejects even a consistent region change between rounds',async()=>{
  const g=fixture(),r=combinedRailwayFixture();
  const read=r.readers.describeEnvironment;let count=0;
  r.readers.describeEnvironment=async args=>{
    if(++count===2){
      r.data.describeEnvironment.services[0].regions=['iad'];
      r.data.describeService.config.deploy.multiRegionConfig={iad:{numReplicas:1}};
      r.data.listDeployments.deployments[0].regions=['iad'];
    }
    return read(args);
  };
  await assert.rejects(acquireSyntheticCombinedReadback(combinedInput(g,r)),
    /Railway evidence changed between rounds/);
});

// The retirement proof stages are mandatory even when the overall job is green.
for (const stage of ["Validate complete runtime retirement audit evidence","Upload runtime retirement audit evidence","Verify uploaded runtime retirement artifact identity and bytes","Upload runtime retirement artifact binding evidence"]) {
  for (const mode of ['skipped','missing','failure','duplicate','in_progress']) {
    test('rejects invalid retirement evidence step '+mode+': '+stage,async()=>{
      const x=fixture(),i=x.j1.steps.findIndex(s=>s.name===stage);
      assert.ok(i>=0,'fixture must contain required retirement step');
      const step=x.j1.steps[i];
      if(mode==='missing') x.j1.steps.splice(i,1);
      else if(mode==='duplicate') x.j1.steps.push({...step});
      else if(mode==='in_progress') step.status=mode;
      else step.conclusion=mode;
      await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
    });
  }
}

// Idempotence alone cannot establish that the exact source/dependencies and first materialization ran.
for (const stage of ['Checkout repository','Set up Node.js','Install exact dependencies','Install exact Business dependencies','Materialize release sources','Verify materialized release state']) {
  for (const mode of ['skipped','missing','failure','duplicate','in_progress']) {
    test('rejects invalid build prerequisite '+mode+': '+stage,async()=>{
      const x=fixture(),i=x.j1.steps.findIndex(s=>s.name===stage);
      assert.ok(i>=0,'fixture must contain required build prerequisite');
      const step=x.j1.steps[i];
      if(mode==='missing') x.j1.steps.splice(i,1);
      else if(mode==='duplicate') x.j1.steps.push({...step});
      else if(mode==='in_progress') step.status=mode;
      else step.conclusion=mode;
      await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),/blocked/);
    });
  }
}

for (const workflow of ['release','synthetic']) {
  test('rejects workflow attempt advancement after fixture download: '+workflow,async()=>{
    const x=fixture(),download=x.readers.downloadArchive,read=x.readers.getJson;
    let runReads=0,downloads=0;
    x.readers.getJson=async url=>{
      if(url.includes('/actions/runs?'))++runReads;
      return read(url);
    };
    x.readers.downloadArchive=async url=>{
      const archive=await download(url);
      assert.equal(runReads,1);
      ++downloads;
      // Same run ID, head, suite and success; only the latest attempt advances.
      x[workflow].run_attempt=2;
      return archive;
    };
    await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),
      /Synthetic GitHub readback blocked: evidence changed during acquisition/);
    assert.equal(downloads,1);
    assert.equal(runReads,2);
  });
}

for (const [label,mutate,reason] of [
  ['release check fails',x=>{x.checks[0].conclusion='failure';},'check identity'],
  ['fixture check cancelled',x=>{x.checks[1].conclusion='cancelled';},'check identity'],
  ['release job fails',x=>{x.j1.conclusion='failure';},'job identity'],
  ['fixture job resumes',x=>{x.j2.status='in_progress';},'job identity'],
  ['release prerequisite skipped',x=>{x.j1.steps[0].conclusion='skipped';},'step conclusion'],
  ['fixture verification fails',x=>{x.j2.steps[0].conclusion='failure';},'step conclusion']
]) {
  test('rejects late job/check drift after fixture download: '+label,async()=>{
    const x=fixture(),download=x.readers.downloadArchive,read=x.readers.getJson;
    let checkReads=0,downloads=0;
    x.readers.getJson=async url=>{
      if(url.includes('/check-runs?'))++checkReads;
      return read(url);
    };
    x.readers.downloadArchive=async url=>{
      const archive=await download(url);
      assert.equal(checkReads,1);
      ++downloads;
      mutate(x);
      return archive;
    };
    await assert.rejects(acquireSyntheticGitHubReadback(x.readers,head),
      new RegExp('Synthetic GitHub readback blocked: '+reason));
    assert.equal(downloads,1);
    assert.equal(checkReads,2);
  });
}
test('stable post-download readback verifies both original jobs and checks again',async()=>{
  const x=fixture(),read=x.readers.getJson,counts=new Map();
  x.readers.getJson=async url=>{
    const path=url.split('?')[0];
    counts.set(path,(counts.get(path)??0)+1);
    return read(url);
  };
  const result=await acquireSyntheticGitHubReadback(x.readers,head);
  for(const path of ['commits/'+head+'/check-runs','actions/runs/11/attempts/1/jobs','actions/runs/12/attempts/1/jobs']){
    assert.equal(counts.get(root+path),2);
  }
  assert.equal(result.deploymentAuthorized,false);
});
