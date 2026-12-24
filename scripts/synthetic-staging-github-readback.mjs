import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { parseSyntheticFixture } from './synthetic-staging-claim.mjs';

const REPO = 'GrafTrahula666/pivnik-bonus-app';
const ROOT = 'https://api.github.com/repos/' + REPO + '/';
const REPO_ID = 1304466389;
const BRANCH = 'ci/p0-release-gate-integration-20261115';
const TARGET = Object.freeze({projectId:'5efb3052-fd66-4a98-a779-cddca688151a',environmentId:'c4f17805-4b95-4602-b119-75fa14190784',serviceId:'97569d66-6716-47fd-9a52-53a6b264d237'});
const RELEASE = {id:326635394,path:'.github/workflows/release-gate.yml',job:'Syntax, tests and dependency audit'};
const FIXTURE = {id:434476590,path:'.github/workflows/synthetic-staging-gate.yml',job:'Verify live CI evidence and emit synthetic-only fixture'};
const REQUIRED = ['Checkout repository','Set up Node.js','Install exact dependencies','Install exact Business dependencies','Materialize release sources','Verify materialized release state','Verify release materialization is idempotent','Validate complete runtime retirement audit evidence','Upload runtime retirement audit evidence','Verify uploaded runtime retirement artifact identity and bytes','Upload runtime retirement artifact binding evidence','Check JavaScript syntax','Run automated tests','Run Business tests with Vitest','Audit Business dependencies','Audit production dependencies','Verify package contents','Build and verify static VK bundle','Upload VK fixture bundle verification evidence','Upload VK fixture bundle bytes (not for publication)'];
const SKIPPED = ['Verify effective main branch rules before production release','Verify existing production secrets without changing them','Build and verify exact production VK artifact','Upload immutable production VK candidate','Deploy exact commit and verify both production services','Upload production dispatch recovery journal','Probe production documents and public endpoints','Verify separate Telegram and VK production accounts','Verify signed Telegram and VK production sessions'];
const sha = x => typeof x === 'string' && /^[a-f0-9]{40}$/.test(x);
const positive = x => Number.isSafeInteger(x) && x > 0;
const hash = b => createHash('sha256').update(b).digest('hex');
const good = x => x?.status === 'completed' && x.conclusion === 'success';
function requireEvidence(ok, reason) {
  if (!ok) throw new Error('Synthetic GitHub readback blocked: ' + reason);
}
function list(x, k) {
  requireEvidence(Array.isArray(x?.[k]) && x.total_count === x[k].length, 'incomplete ' + k);
  return x[k];
}
function only(a, predicate, reason) {
  const found = a.filter(predicate);
  requireEvidence(found.length === 1, reason);
  return found[0];
}
function steps(job, names, conclusion) {
  requireEvidence(Array.isArray(job.steps), 'missing steps');
  for (const name of names) {
    const step = only(job.steps, s => s.name === name, 'missing or duplicate step');
    requireEvidence(step.status === 'completed' && step.conclusion === conclusion, 'step conclusion');
  }
}
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i=0;i<8;i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Bounded, in-memory two-entry ZIP subset. No extraction to disk or ZIP64. */
export function decodeSyntheticFixtureZip(zip) {
  requireEvidence(Buffer.isBuffer(zip) && zip.length >= 22 && zip.length <= 65536, 'archive size');
  const end = zip.length - 22;
  const u16 = n => zip.readUInt16LE(n);
  const u32 = n => zip.readUInt32LE(n);
  requireEvidence(u32(end) === 0x06054b50 && u16(end+4) === 0 && u16(end+6) === 0 &&
    u16(end+8) === 2 && u16(end+10) === 2 && u16(end+20) === 0, 'archive directory');
  const start = u32(end+16);
  requireEvidence(start <= end && start + u32(end+12) === end, 'archive directory bounds');
  let cursor = start;
  const entries = new Map(), ranges = [];
  for (let i=0;i<2;i++) {
    requireEvidence(cursor+46 <= end && u32(cursor) === 0x02014b50, 'central entry');
    const flags=u16(cursor+8), method=u16(cursor+10), crc=u32(cursor+16);
    const compressed=u32(cursor+20), size=u32(cursor+24), n=u16(cursor+28);
    const extra=u16(cursor+30), comment=u16(cursor+32), offset=u32(cursor+42);
    const next=cursor+46+n+extra+comment;
    requireEvidence(next<=end && u16(cursor+34)===0 && (flags & ~0x080e)===0 &&
      (method===0 || method===8) && size>0 && size<=16384 && compressed>0 &&
      offset+30<=start && u32(offset)===0x04034b50, 'entry bounds or format');
    // ASCII decoding masks high bits; latin1 preserves bytes for the exact allowlist.
    const name=zip.subarray(cursor+46,cursor+46+n).toString('latin1');
    requireEvidence(['fixture.json','SHA256SUMS'].includes(name) && !entries.has(name) &&
      u16(offset+6)===flags && u16(offset+8)===method && u16(offset+26)===n, 'entry name or header');
    const dataStart=offset+30+n+u16(offset+28);
    const dataEnd=dataStart+compressed;
    requireEvidence(dataEnd<=start && zip.subarray(offset+30,offset+30+n).equals(zip.subarray(cursor+46,cursor+46+n)), 'local entry bounds');
    if (!(flags & 8)) requireEvidence(u32(offset+14)===crc && u32(offset+18)===compressed && u32(offset+22)===size, 'local entry sizes');
    let rangeEnd=dataEnd;
    if (flags & 8) {
      requireEvidence(dataEnd+12<=start,'descriptor bounds');
      const d=dataEnd+(u32(dataEnd)===0x08074b50?4:0);
      requireEvidence(d+12<=start && u32(d)===crc && u32(d+4)===compressed && u32(d+8)===size,'descriptor mismatch');
      rangeEnd=d+12;
    }
    const packed=zip.subarray(dataStart,dataEnd);
    let bytes;
    try {
      if (method===0) bytes=Buffer.from(packed);
      else {
        const decoded=inflateRawSync(packed,{maxOutputLength:16384,info:true});
        requireEvidence(decoded.engine.bytesWritten===packed.length,'trailing deflate bytes');
        bytes=decoded.buffer;
      }
    }
    catch { throw new Error('Synthetic GitHub readback blocked: invalid deflate'); }
    requireEvidence(bytes.length===size && crc32(bytes)===crc, 'entry checksum');
    entries.set(name,bytes);
    ranges.push([offset,rangeEnd]);
    cursor=next;
  }
  ranges.sort((a,b)=>a[0]-b[0]);
  requireEvidence(cursor===end && ranges[0][0]===0 && ranges[0][1]===ranges[1][0] && ranges[1][1]===start,'archive layout');
  const raw=entries.get('fixture.json');
  requireEvidence(entries.get('SHA256SUMS').equals(Buffer.from(hash(raw)+'  fixture.json\n')), 'fixture manifest');
  return raw;
}

/**
 * Trusted operator must bind authenticated, bounded GET-only JSON and archive
 * readers. No token handling, URL from artifact payload, claim or deployment.
 * Caller must combine with Railway readback using the oldest observation.
 */
export async function acquireSyntheticGitHubReadback(readers, expectedHead) {
  requireEvidence(sha(expectedHead) && typeof readers?.getJson==='function' &&
    typeof readers.downloadArchive==='function', 'trusted readers and expected head required');
  const observedAt=Date.now(), started=performance.now();
  let timer;
  const controller=new AbortController();
  const read=async path => {
    try { return await readers.getJson(ROOT+path, controller.signal); }
    catch { throw new Error('Synthetic GitHub readback blocked: provider read failed'); }
  };
  async function identity() {
    const [p,main]=await Promise.all([read('pulls/496'),read('git/ref/heads/main')]);
    requireEvidence(p?.number===496 && p.state==='open' && p.draft===true &&
      p.head?.sha===expectedHead && p.head.ref===BRANCH && p.head.repo?.id===REPO_ID &&
      p.head.repo.full_name===REPO && p.base?.ref==='main' && p.base.repo?.id===REPO_ID &&
      p.base.repo.full_name===REPO && sha(p.base.sha) && sha(p.merge_commit_sha) &&
      main?.ref==='refs/heads/main' && main.object?.sha===p.base.sha, 'PR or main changed');
    const [h,m]=await Promise.all([read('git/commits/'+expectedHead),read('git/commits/'+p.merge_commit_sha)]);
    requireEvidence(h?.sha===expectedHead && m?.sha===p.merge_commit_sha && sha(h.tree?.sha) &&
      m.tree?.sha===h.tree.sha && Array.isArray(m.parents) && m.parents.length===2 &&
      m.parents[0].sha===p.base.sha && m.parents[1].sha===expectedHead,'merge tree differs from head');
    return {headSha:expectedHead,baseSha:p.base.sha,mergeSha:p.merge_commit_sha,treeSha:h.tree.sha};
  }
  function validateRun(run, spec) {
    requireEvidence(positive(run?.id) && positive(run.run_attempt) && positive(run.check_suite_id) &&
      run.workflow_id===spec.id && run.path===spec.path && run.event==='pull_request' &&
      run.head_sha===expectedHead && run.head_branch===BRANCH && run.repository?.id===REPO_ID &&
      run.repository.full_name===REPO && run.head_repository?.id===REPO_ID &&
      run.head_repository.full_name===REPO && Array.isArray(run.pull_requests) &&
      run.pull_requests.some(p=>p.number===496) && good(run), 'workflow identity or conclusion');
  }
  async function getRuns() {
    // One complete repository-scoped read works with bounded connector GETs.
    // Do not infer success from the first matching run or from a partial page.
    const query='?event=pull_request&head_sha='+expectedHead+'&branch='+BRANCH+'&per_page=100';
    const rows=list(await read('actions/runs'+query),'workflow_runs');
    requireEvidence(rows.length<=100 && rows.every(r=>positive(r?.id) &&
      positive(r.workflow_id) && r.head_sha===expectedHead && r.head_branch===BRANCH &&
      r.event==='pull_request' && r.repository?.id===REPO_ID &&
      r.repository.full_name===REPO && r.head_repository?.id===REPO_ID &&
      r.head_repository.full_name===REPO) &&
      new Set(rows.map(r=>r.id)).size===rows.length,'workflow list scope or duplicate ID');
    return [RELEASE,FIXTURE].map(spec=>{
      const run=only(rows,r=>r.workflow_id===spec.id,'missing or ambiguous workflow');
      validateRun(run,spec);
      return run;
    });
  }
  async function verifyJob(run,spec,checks) {
    const jobs=list(await read('actions/runs/'+run.id+'/attempts/'+run.run_attempt+'/jobs?per_page=100'),'jobs');
    const job=only(jobs,j=>j.name===spec.job,'missing or duplicate job');
    requireEvidence(positive(job.id) && job.run_id===run.id && job.run_attempt===run.run_attempt &&
      job.head_sha===expectedHead && good(job) && job.check_run_url===ROOT+'check-runs/'+job.id,'job identity');
    const check=only(checks,c=>c.id===job.id,'missing or duplicate check');
    requireEvidence(check.head_sha===expectedHead && check.app?.id===15368 &&
      check.check_suite?.id===run.check_suite_id && good(check),'check identity');
    if (spec===RELEASE) {steps(job,REQUIRED,'success'); steps(job,SKIPPED,'skipped');}
    else steps(job,['Verify exact PR SHA, release run, attempt, job and check','Upload harmless SHA-bound fixture'],'success');
    return job.id;
  }
  async function artifact(run) {
    const name='synthetic-staging-fixture-'+run.id+'-'+run.run_attempt+'-'+expectedHead;
    const rows=list(await read('actions/runs/'+run.id+'/artifacts?per_page=100'),'artifacts');
    const a=only(rows,x=>x.name===name,'missing or duplicate artifact');
    requireEvidence(positive(a.id) && a.expired===false && positive(a.size_in_bytes) &&
      a.size_in_bytes<=65536 && /^sha256:[a-f0-9]{64}$/.test(a.digest) &&
      a.workflow_run?.id===run.id && a.workflow_run.repository_id===REPO_ID &&
      a.workflow_run.head_repository_id===REPO_ID && a.workflow_run.head_branch===BRANCH &&
      a.workflow_run.head_sha===expectedHead,'artifact provenance');
    return {id:a.id,digest:a.digest,size:a.size_in_bytes};
  }
  async function acquire() {
    const git=await identity();
    const [[release,fixture],checkData]=await Promise.all([getRuns(),read('commits/'+expectedHead+'/check-runs?filter=all&per_page=100')]);
    const checks=list(checkData,'check_runs');
    const [releaseJobId,fixtureJobId,a]=await Promise.all([verifyJob(release,RELEASE,checks),verifyJob(fixture,FIXTURE,checks),artifact(fixture)]);
    let zip;
    try { zip=await readers.downloadArchive(ROOT+'actions/artifacts/'+a.id+'/zip',controller.signal); }
    catch { throw new Error('Synthetic GitHub readback blocked: archive download failed'); }
    requireEvidence(Buffer.isBuffer(zip) && zip.length===a.size && 'sha256:'+hash(zip)===a.digest,'archive digest');
    const raw=decodeSyntheticFixtureZip(zip);
    let f;
    try { f=parseSyntheticFixture(raw); } catch { throw new Error('Synthetic GitHub readback blocked: fixture JSON'); }
    const expected={...git,fixtureOnly:true,deploymentAuthorized:false,liveRailwayVerified:false,repository:REPO,pr:496,
      releaseRunId:release.id,releaseRunAttempt:release.run_attempt,releaseJobId,checkRunId:releaseJobId,
      fixtureRunId:String(fixture.id),fixtureRunAttempt:String(fixture.run_attempt),negativeControlsPassed:6};
    requireEvidence(f && Object.keys(f).length===Object.keys(expected).length+1 &&
      Object.entries(expected).every(([k,v])=>f[k]===v) &&
      Object.keys(f.targetLabelOnly??{}).length===3 &&
      Object.entries(TARGET).every(([k,v])=>f.targetLabelOnly[k]===v),'fixture identity');
    const [freshGit,[freshRelease,freshFixture],freshArtifact,freshCheckData]=await Promise.all([identity(),getRuns(),artifact(fixture),read('commits/'+expectedHead+'/check-runs?filter=all&per_page=100')]);
    requireEvidence(Object.keys(git).every(k=>freshGit[k]===git[k]) &&
      [ [release,freshRelease],[fixture,freshFixture] ].every(([old,current])=>old.id===current.id &&
        old.run_attempt===current.run_attempt && old.check_suite_id===current.check_suite_id) &&
      a.id===freshArtifact.id && a.digest===freshArtifact.digest && a.size===freshArtifact.size,'evidence changed during acquisition');
    // Revalidate both jobs and checks after the download, not just their parent runs.
    const freshChecks=list(freshCheckData,'check_runs');
    const [freshReleaseJobId,freshFixtureJobId]=await Promise.all([verifyJob(freshRelease,RELEASE,freshChecks),verifyJob(freshFixture,FIXTURE,freshChecks)]);
    requireEvidence(freshReleaseJobId===releaseJobId && freshFixtureJobId===fixtureJobId,'job or check changed during acquisition');
    return {raw,evidence:{...git,releaseRunId:release.id,releaseRunAttempt:release.run_attempt,releaseJobId,
      checkRunId:releaseJobId,fixtureRunId:String(fixture.id),fixtureRunAttempt:String(fixture.run_attempt),
      fixtureSha256:hash(raw),artifactId:a.id,releaseConclusion:'success',fixtureConclusion:'success',
      requiredStepsVerified:REQUIRED.length,productionStepsSkipped:SKIPPED.length,checkAppId:15368,
      openDraft:true,artifactExpired:false,target:{...TARGET},observedAt},fixtureJobId,deploymentAuthorized:false};
  }
  try {
    const result=await Promise.race([acquire(),new Promise((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(new Error('Synthetic GitHub readback blocked: read deadline'));},20000);
    })]);
    requireEvidence(performance.now()-started<=20000 && Date.now()>=observedAt && Date.now()-observedAt<=20000,'read window exceeded');
    return result;
  } finally {clearTimeout(timer);controller.abort();}
}
