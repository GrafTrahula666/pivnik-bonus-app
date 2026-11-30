// Read-only transport for synthetic-staging-github-readback.mjs.
// Never use a production/write token here. No runtime or deployment entrypoint.
const ROOT = 'https://api.github.com/repos/GrafTrahula666/pivnik-bonus-app/';
const BRANCH = 'ci/p0-release-gate-integration-20261115';
const SHA = '[a-f0-9]{40}';
const ID = '[1-9][0-9]{0,15}';
const jsonPaths = [
  /^pulls\/496$/,
  /^git\/ref\/heads\/main$/,
  new RegExp('^git/commits/'+SHA+'$'),
  new RegExp('^actions/runs\\?event=pull_request&head_sha='+SHA+'&branch='+BRANCH+'&per_page=100
  new RegExp('^actions/runs/'+ID+'/attempts/'+ID+'/jobs\\?per_page=100$'),
  new RegExp('^actions/runs/'+ID+'/artifacts\\?per_page=100$'),
  new RegExp('^commits/'+SHA+'/check-runs\\?filter=all&per_page=100$')
];
const archivePath = new RegExp('^actions/artifacts/'+ID+'/zip$');
const JSON_LIMIT = 8*1024*1024, ZIP_LIMIT = 65536;
const blocked = () => new Error('Synthetic GitHub transport blocked');
function requireTransport(ok) { if (!ok) throw blocked(); }
function discard(response) {
  try { Promise.resolve(response?.body?.cancel()).catch(()=>{}); } catch {}
}
async function bytes(response, limit, signal) {
  const size=response.headers.get('content-length');
  requireTransport(size===null || (/^\d+$/.test(size) && Number(size)<=limit));
  requireTransport(response.body && typeof response.body.getReader==='function');
  const reader=response.body.getReader();
  let length=0, chunks=[];
  try {
    for (;;) {
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done) break;
      requireTransport(value instanceof Uint8Array);
      length+=value.byteLength;
      requireTransport(length<=limit);
      chunks.push(Buffer.from(value));
    }
    requireTransport(length>0);
    return Buffer.concat(chunks,length);
  } finally {
    try { Promise.resolve(reader.cancel()).catch(()=>{}); } catch {}
    try { reader.releaseLock(); } catch {}
  }
}

/**
 * The operator supplies a repository-scoped read-only token and exact, independently
 * approved artifact storage host(s). No auto-follow, alternate API origin or write API.
 * fetchImpl is a trusted dependency-injection seam for tests, not caller input.
 */
export function createSyntheticGitHubTransport({
  token, artifactHosts=[], timeoutMs=5000, fetchImpl=globalThis.fetch
}={}) {
  requireTransport(typeof token==='string' && token.length>0 && token.length<=4096 &&
    !/\s|[\x00-\x1f\x7f]/.test(token) && typeof fetchImpl==='function');
  requireTransport(Number.isSafeInteger(timeoutMs) && timeoutMs>=1 && timeoutMs<=10000);
  requireTransport(Array.isArray(artifactHosts) && artifactHosts.length<=16 &&
    artifactHosts.every(h=>typeof h==='string' &&
      /^productionresultssa[0-9]+\.blob\.core\.windows\.net$/.test(h)));
  const hosts=new Set(artifactHosts);
  function checkedApi(url, archive) {
    requireTransport(typeof url==='string' && url.startsWith(ROOT) && !/[\x00-\x20\x7f\\]/.test(url));
    const tail=url.slice(ROOT.length);
    requireTransport(archive?archivePath.test(tail):jsonPaths.some(p=>p.test(tail)));
    return url;
  }
  async function bounded(parent, run) {
    const controller=new AbortController();
    let timer, onAbort;
    try {
      requireTransport(parent===undefined || parent instanceof AbortSignal);
      parent?.throwIfAborted();
      const signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal;
      const cancellation=new Promise((_,reject)=>{
        onAbort=()=>reject(blocked());
        signal.addEventListener('abort',onAbort,{once:true});
        timer=setTimeout(()=>controller.abort(),timeoutMs);
      });
      try {
        signal.throwIfAborted();
        return await Promise.race([run(signal), cancellation]);
      } finally { signal.removeEventListener('abort',onAbort); }
    } catch { throw blocked(); }
    finally { clearTimeout(timer); controller.abort(); }
  }
  async function request(url, signal, authenticated, archive) {
    signal.throwIfAborted();
    const headers=authenticated?{
      Authorization:'Bearer '+token, Accept:archive?'application/octet-stream':'application/vnd.github+json',
      'X-GitHub-Api-Version':'2022-11-28'
    }:{Accept:'application/octet-stream'};
    const response=await fetchImpl(url,{method:'GET',headers,redirect:'manual',
      credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal});
    if(signal.aborted) { discard(response); throw blocked(); }
    return response;
  }
  async function getJson(url, signal) {
    return bounded(signal,async s=>{
      const response=await request(checkedApi(url,false),s,true,false);
      try {
        requireTransport(response.status===200 && !response.redirected &&
          /^application\/(?:json|vnd\.github\+json)(?:\s*;|$)/i.test(response.headers.get('content-type')||''));
        return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await bytes(response,JSON_LIMIT,s)));
      } finally { discard(response); }
    });
  }
  async function downloadArchive(url, signal) {
    return bounded(signal,async s=>{
      let response=await request(checkedApi(url,true),s,true,true);
      try {
        requireTransport(!response.redirected);
        if(response.status===302) {
          const location=response.headers.get('location');
          requireTransport(typeof location==='string' && location.startsWith('https://') &&
            location.length<=16384 && !/[\x00-\x20\x7f\\]/.test(location));
          const target=new URL(location);
          requireTransport(target.protocol==='https:' && !target.username && !target.password &&
            !target.port && !target.hash && hosts.has(target.hostname) &&
            target.host===target.hostname && target.pathname!=='/' && target.search.length>1);
          discard(response);
          // Signed storage URL is treated as opaque and never receives GitHub credentials.
          response=await request(target.href,s,false,true);
        }
        requireTransport(response.status===200 && !response.redirected);
        return await bytes(response,ZIP_LIMIT,s);
      } finally { discard(response); }
    });
  }
  return Object.freeze({getJson,downloadArchive});
}
),
  new RegExp('^actions/runs/'+ID+'/attempts/'+ID+'/jobs\\?per_page=100$'),
  new RegExp('^actions/runs/'+ID+'/artifacts\\?per_page=100$'),
  new RegExp('^commits/'+SHA+'/check-runs\\?filter=all&per_page=100$')
];
const archivePath = new RegExp('^actions/artifacts/'+ID+'/zip$');
const JSON_LIMIT = 8*1024*1024, ZIP_LIMIT = 65536;
const blocked = () => new Error('Synthetic GitHub transport blocked');
function requireTransport(ok) { if (!ok) throw blocked(); }
function discard(response) {
  try { Promise.resolve(response?.body?.cancel()).catch(()=>{}); } catch {}
}
async function bytes(response, limit, signal) {
  const size=response.headers.get('content-length');
  requireTransport(size===null || (/^\d+$/.test(size) && Number(size)<=limit));
  requireTransport(response.body && typeof response.body.getReader==='function');
  const reader=response.body.getReader();
  let length=0, chunks=[];
  try {
    for (;;) {
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done) break;
      requireTransport(value instanceof Uint8Array);
      length+=value.byteLength;
      requireTransport(length<=limit);
      chunks.push(Buffer.from(value));
    }
    requireTransport(length>0);
    return Buffer.concat(chunks,length);
  } finally {
    try { Promise.resolve(reader.cancel()).catch(()=>{}); } catch {}
    try { reader.releaseLock(); } catch {}
  }
}

/**
 * The operator supplies a repository-scoped read-only token and exact, independently
 * approved artifact storage host(s). No auto-follow, alternate API origin or write API.
 * fetchImpl is a trusted dependency-injection seam for tests, not caller input.
 */
export function createSyntheticGitHubTransport({
  token, artifactHosts=[], timeoutMs=5000, fetchImpl=globalThis.fetch
}={}) {
  requireTransport(typeof token==='string' && token.length>0 && token.length<=4096 &&
    !/\s|[\x00-\x1f\x7f]/.test(token) && typeof fetchImpl==='function');
  requireTransport(Number.isSafeInteger(timeoutMs) && timeoutMs>=1 && timeoutMs<=10000);
  requireTransport(Array.isArray(artifactHosts) && artifactHosts.length<=16 &&
    artifactHosts.every(h=>typeof h==='string' &&
      /^productionresultssa[0-9]+\.blob\.core\.windows\.net$/.test(h)));
  const hosts=new Set(artifactHosts);
  function checkedApi(url, archive) {
    requireTransport(typeof url==='string' && url.startsWith(ROOT) && !/[\x00-\x20\x7f\\]/.test(url));
    const tail=url.slice(ROOT.length);
    requireTransport(archive?archivePath.test(tail):jsonPaths.some(p=>p.test(tail)));
    return url;
  }
  async function bounded(parent, run) {
    const controller=new AbortController();
    let timer, onAbort;
    try {
      requireTransport(parent===undefined || parent instanceof AbortSignal);
      parent?.throwIfAborted();
      const signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal;
      const cancellation=new Promise((_,reject)=>{
        onAbort=()=>reject(blocked());
        signal.addEventListener('abort',onAbort,{once:true});
        timer=setTimeout(()=>controller.abort(),timeoutMs);
      });
      try {
        signal.throwIfAborted();
        return await Promise.race([run(signal), cancellation]);
      } finally { signal.removeEventListener('abort',onAbort); }
    } catch { throw blocked(); }
    finally { clearTimeout(timer); controller.abort(); }
  }
  async function request(url, signal, authenticated, archive) {
    signal.throwIfAborted();
    const headers=authenticated?{
      Authorization:'Bearer '+token, Accept:archive?'application/octet-stream':'application/vnd.github+json',
      'X-GitHub-Api-Version':'2022-11-28'
    }:{Accept:'application/octet-stream'};
    const response=await fetchImpl(url,{method:'GET',headers,redirect:'manual',
      credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal});
    if(signal.aborted) { discard(response); throw blocked(); }
    return response;
  }
  async function getJson(url, signal) {
    return bounded(signal,async s=>{
      const response=await request(checkedApi(url,false),s,true,false);
      try {
        requireTransport(response.status===200 && !response.redirected &&
          /^application\/(?:json|vnd\.github\+json)(?:\s*;|$)/i.test(response.headers.get('content-type')||''));
        return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await bytes(response,JSON_LIMIT,s)));
      } finally { discard(response); }
    });
  }
  async function downloadArchive(url, signal) {
    return bounded(signal,async s=>{
      let response=await request(checkedApi(url,true),s,true,true);
      try {
        requireTransport(!response.redirected);
        if(response.status===302) {
          const location=response.headers.get('location');
          requireTransport(typeof location==='string' && location.startsWith('https://') &&
            location.length<=16384 && !/[\x00-\x20\x7f\\]/.test(location));
          const target=new URL(location);
          requireTransport(target.protocol==='https:' && !target.username && !target.password &&
            !target.port && !target.hash && hosts.has(target.hostname) &&
            target.host===target.hostname && target.pathname!=='/' && target.search.length>1);
          discard(response);
          // Signed storage URL is treated as opaque and never receives GitHub credentials.
          response=await request(target.href,s,false,true);
        }
        requireTransport(response.status===200 && !response.redirected);
        return await bytes(response,ZIP_LIMIT,s);
      } finally { discard(response); }
    });
  }
  return Object.freeze({getJson,downloadArchive});
}
