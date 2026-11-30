import test from 'node:test';
import assert from 'node:assert/strict';
import {createSyntheticGitHubTransport} from '../scripts/synthetic-staging-github-transport.mjs';

const root='https://api.github.com/repos/GrafTrahula666/pivnik-bonus-app/';
const host='productionresultssa0.blob.core.windows.net';
const signed='https://'+host+'/fixture/a.zip?sig=synthetic-secret';
const token='fixture-token-never-log';
const err=/^Synthetic GitHub transport blocked$/;
const make=(fetchImpl, options={})=>createSyntheticGitHubTransport({token,artifactHosts:[host],fetchImpl,...options});
const json=()=>new Response('{"ok":true}',{headers:{'content-type':'application/json'}});
const redirect=(location)=>new Response(null,{status:302,headers:{location}});
const zip=()=>new Response(Uint8Array.of(1,2,3));
const rejected=(p)=>assert.rejects(p,{message:err});

test('GitHub transport only performs exact allowlisted authenticated GETs',async()=>{
  const seen=[];
  const t=make(async(u,o)=>{seen.push([u,o]);return json();});
  const sha='a'.repeat(40),branch='ci/p0-release-gate-integration-20261115';
  const paths=['pulls/496','git/ref/heads/main','git/commits/'+sha,
    'actions/runs?event=pull_request&head_sha='+sha+'&branch='+branch+'&per_page=100',
    'actions/runs/123/attempts/1/jobs?per_page=100','actions/runs/123/artifacts?per_page=100',
    'commits/'+sha+'/check-runs?filter=all&per_page=100'];
  for(const path of paths) assert.deepEqual(await t.getJson(root+path),{ok:true});
  assert.equal(seen.length,paths.length);
  for(const [u,o] of seen) {
    assert.ok(u.startsWith(root));assert.equal(o.method,'GET');assert.equal(o.redirect,'manual');
    assert.equal(o.credentials,'omit');assert.equal(o.headers.Authorization,'Bearer '+token);
  }
  assert.deepEqual(Object.keys(t).sort(),['downloadArchive','getJson']);
});

test('GitHub transport blocks endpoint substitution before credentials or network',async()=>{
  let calls=0;const t=make(async()=>{calls++;return json();});
  for(const url of [
    'https://example.com/pulls/496',root+'pulls/497',root+'issues/496',
    root+'pulls/496?x=1',root+'pulls/496/../496',root+'pulls/%34%39%36',
    root+'actions/runs/1/rerun',root+'actions/artifacts/1/zip',
    root.replace('api.github.com','api.github.com.evil.test')+'pulls/496',
    root.replace('https://','http://')+'pulls/496',
    root.replace('api.github.com','user@api.github.com')+'pulls/496',
    root+'actions/workflows/1/runs?event=pull_request',
    root+'actions/runs',root+'actions/runs?event=pull_request',
    root+'actions/runs?event=pull_request&head_sha='+'a'.repeat(40)+'&branch=main&per_page=100',
    root+'actions/runs?event=pull_request&head_sha='+'a'.repeat(40)+'&branch=ci/p0-release-gate-integration-20261115&per_page=100&page=2',
    root+'pulls/496#fragment',root+'pulls/496\n',root+'pulls/496\r'
  ]) await rejected(t.getJson(url));
  await rejected(t.downloadArchive(root+'pulls/496'));
  await rejected(t.downloadArchive(root+'actions/artifacts/1/zip?x=1'));
  assert.equal(calls,0);
  assert.throws(()=>make(async()=>json(),{artifactHosts:['evil.test']}),{message:err});
  assert.throws(()=>make(async()=>json(),{token:''}),{message:err});
});

test('GitHub transport accepts one approved artifact redirect without forwarding token',async()=>{
  const seen=[];
  const t=make(async(u,o)=>{seen.push([u,o]);return seen.length===1?redirect(signed):zip();});
  assert.deepEqual(await t.downloadArchive(root+'actions/artifacts/123/zip'),Buffer.from([1,2,3]));
  assert.equal(seen.length,2);
  assert.equal(seen[1][0],signed);
  assert.deepEqual(seen[1][1].headers,{Accept:'application/octet-stream'});
  assert.equal(seen[1][1].redirect,'manual');
  assert.equal(seen[1][1].referrerPolicy,'no-referrer');
});

test('GitHub transport blocks unauthorized redirect targets, chains and JSON redirects',async()=>{
  for(const url of [
    'http://'+host+'/a?sig=x','https://evil.test/a?sig=x',
    'https://'+host+'.evil.test/a?sig=x','https://productionresultssa9.blob.core.windows.net/a?sig=x',
    'https://user@'+host+'/a?sig=x','https://'+host+':444/a?sig=x',
    'https://'+host+'/a?sig=x#fragment','/a?sig=x','https://'+host+'/a'
  ]) {
    let calls=0;const t=make(async()=>{calls++;return redirect(url);});
    await rejected(t.downloadArchive(root+'actions/artifacts/123/zip'));assert.equal(calls,1);
  }
  let calls=0;const t=make(async()=>{calls++;return redirect(signed);});
  await rejected(t.getJson(root+'pulls/496'));assert.equal(calls,1);
  await rejected(t.downloadArchive(root+'actions/artifacts/123/zip'));assert.equal(calls,3);
  const noHosts=make(async()=>redirect(signed),{artifactHosts:[]});
  await rejected(noHosts.downloadArchive(root+'actions/artifacts/123/zip'));
});

test('GitHub transport rejects non-200, malformed and oversized responses without leaking errors',async()=>{
  for(const status of [206,401,403,404,429,500]) await rejected(make(async()=>new Response(token,{status})).getJson(root+'pulls/496'));
  await rejected(make(async()=>new Response(token,{headers:{'content-type':'application/json'}})).getJson(root+'pulls/496'));
  await rejected(make(async()=>new Response('{"ok":true}')).getJson(root+'pulls/496'));
  await rejected(make(async()=>new Response(new Uint8Array(65537))).downloadArchive(root+'actions/artifacts/123/zip'));
  await rejected(make(async()=>new Response('x',{headers:{'content-length':'99999999'}})).downloadArchive(root+'actions/artifacts/123/zip'));
  await rejected(make(async()=>{throw new Error(token);}).getJson(root+'pulls/496'));
});

test('GitHub transport deadline and parent abort cover headers and body',async()=>{
  let observed;
  const stalled=make(async(_u,o)=>{observed=o.signal;return new Promise(()=>{});},{timeoutMs:20});
  await rejected(stalled.getJson(root+'pulls/496'));assert.equal(observed.aborted,true);
  const controller=new AbortController();
  const pending=stalled.getJson(root+'pulls/496',controller.signal);
  controller.abort();await rejected(pending);assert.equal(observed.aborted,true);
  const body=make(async()=>new Response(new ReadableStream({pull(){return new Promise(()=>{});}})),{timeoutMs:20});
  await rejected(body.downloadArchive(root+'actions/artifacts/123/zip'));
});

test('GitHub transport rejects ambiguous API JSON before interpreting evidence',async()=>{
  for(const payload of [
    '{"conclusion":"failure","conclusion":"success"}',
    '{"head_sha":"bad","head_\\u0073ha":"good"}',
    '{"jobs":[{"status":"queued","status":"completed"}]}',
    '{"check_runs":[{"conclusion":"failure"}],"check_runs":[]}',
    Uint8Array.of(0x22,0xff,0x22),
    '\uFEFF{}'
  ]) {
    const t=make(async()=>new Response(payload,{headers:{'content-type':'application/json'}}));
    await rejected(t.getJson(root+'pulls/496'));
  }
  const valid='{"\\u006fk":true,"message":"\\"conclusion\\": false","jobs":[{"id":1},{"id":2}],"padding":"'+ 'x'.repeat(20000)+'"}';
  const t=make(async()=>new Response(valid,{headers:{'content-type':'application/json'}}));
  assert.deepEqual(await t.getJson(root+'pulls/496'),JSON.parse(valid));
});
