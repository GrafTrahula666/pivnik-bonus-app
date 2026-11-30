import { isDeepStrictEqual } from 'node:util';

// Bounded staging-only Railway connector binding. No deploy API or credentials.
export function createSyntheticRailwayTransport({invoke, timeoutMs=8000}={}) {
  const blocked=()=>new Error('Synthetic Railway transport blocked');
  if(typeof invoke!=='function' || !Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>9000) throw blocked();
  const environment=Object.freeze({
    projectId:'5efb3052-fd66-4a98-a779-cddca688151a',
    environmentId:'c4f17805-4b95-4602-b119-75fa14190784'
  });
  const service=Object.freeze({...environment,serviceId:'97569d66-6716-47fd-9a52-53a6b264d237'});
  const maxChars=262144;
  function exact(input, expected) {
    return input!==null && typeof input==='object' && !Array.isArray(input) &&
      Reflect.ownKeys(input).length===Object.keys(expected).length &&
      Object.keys(expected).every(k=>Object.hasOwn(input,k) && input[k]===expected[k]);
  }
  async function read(operation, expected, input, required) {
    let timer;
    try {
      if(!exact(input,expected)) throw blocked();
      const started=Date.now();
      const result=await Promise.race([
        Promise.resolve().then(()=>invoke(operation,expected)),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(blocked()),timeoutMs);})
      ]);
      if(Date.now()<started || Date.now()-started>timeoutMs ||
         !result || typeof result!=='object' || Array.isArray(result) ||
         Object.hasOwn(result,'error') || result.isError===true) throw blocked();
      const raw=JSON.stringify(result);
      if(typeof raw!=='string' || raw.length>maxChars) throw blocked();
      const copy=JSON.parse(raw);
      // Do not turn malformed connector values (e.g. NaN) into valid null evidence.
      if(!isDeepStrictEqual(result,copy)) throw blocked();
      if(!copy || typeof copy!=='object' || Array.isArray(copy) ||
         Object.hasOwn(copy,'error') || copy.isError===true ||
         !required.every(k=>Object.hasOwn(copy,k)) ||
         Date.now()<started || Date.now()-started>timeoutMs) throw blocked();
      return copy;
    } catch { throw blocked(); }
    finally { clearTimeout(timer); }
  }
  const health=Object.freeze({...environment,includeSuccessful:true});
  const deployments=Object.freeze({...service,limit:1});
  return Object.freeze({
    describeEnvironment:args=>read('describe_environment',environment,args,['project','environment','services','staged']),
    describeService:args=>read('describe_service',service,args,['service','environment','config','variableNames']),
    environmentStatus:args=>read('environment_status',health,args,['environment','services','pendingWork','summary']),
    listDeployments:args=>read('list_deployments',deployments,args,['deployments'])
  });
}
