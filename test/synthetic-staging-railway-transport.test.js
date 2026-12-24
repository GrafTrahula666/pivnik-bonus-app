import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticRailwayTransport } from '../scripts/synthetic-staging-railway-transport.mjs';

const E={projectId:'5efb3052-fd66-4a98-a779-cddca688151a',environmentId:'c4f17805-4b95-4602-b119-75fa14190784'};
const S={...E,serviceId:'97569d66-6716-47fd-9a52-53a6b264d237'};
const fixtures={
  describe_environment:{project:{},environment:{},services:[],staged:null},
  describe_service:{service:{},environment:{},config:{},variableNames:[]},
  environment_status:{environment:{},services:[],pendingWork:[],summary:{}},
  list_deployments:{deployments:[]}
};
const blocked=/^Synthetic Railway transport blocked$/;
const rejects=p=>assert.rejects(p,{message:blocked});

test('Railway transport permits only four exact connector reads',async()=>{
  const calls=[];
  const t=createSyntheticRailwayTransport({invoke:(op,args)=>{
    assert.ok(Object.isFrozen(args)); calls.push([op,args]); return fixtures[op];
  }});
  assert.ok(Object.isFrozen(t));
  assert.deepEqual(Object.keys(t).sort(),['describeEnvironment','describeService','environmentStatus','listDeployments'].sort());
  assert.deepEqual(await Promise.all([t.describeEnvironment(E),t.describeService(S),t.environmentStatus({...E,includeSuccessful:true}),t.listDeployments({...S,limit:1})]),Object.values(fixtures));
  assert.deepEqual(calls,[
    ['describe_environment',E],['describe_service',S],
    ['environment_status',{...E,includeSuccessful:true}],['list_deployments',{...S,limit:1}]
  ]);
});

test('Railway transport rejects foreign scopes and extra arguments before dispatch',async()=>{
  let calls=0; const t=createSyntheticRailwayTransport({invoke:()=>{calls++;}});
  for(const args of [null,[],{}, {...E,projectId:'production'}, {...E,environmentId:'other'}, {...E,link_id:'other'}, {...E,region:'sfo'}, Object.create(E)]) await rejects(t.describeEnvironment(args));
  await rejects(t.describeService({...S,serviceId:'production'}));
  await rejects(t.describeService({...S,token:'not-allowed'}));
  await rejects(t.environmentStatus({...E,includeSuccessful:false}));
  await rejects(t.environmentStatus({...E,includeSuccessful:true,limit:1}));
  await rejects(t.listDeployments({...S,limit:2}));
  assert.equal(calls,0);
});

test('Railway transport rejects missing and invalid provider envelopes',async()=>{
  for(const result of [null,[],{},42,'json',{error:'private'},{...fixtures.describe_environment,isError:true},{...fixtures.describe_environment,error:null}]){
    await rejects(createSyntheticRailwayTransport({invoke:()=>result}).describeEnvironment(E));
  }
  const original=fixtures.describe_environment;
  const result=await createSyntheticRailwayTransport({invoke:()=>original}).describeEnvironment(E);
  assert.notEqual(result,original);
  result.services.push('changed'); assert.equal(original.services.length,0);
});

test('Railway transport sanitizes synchronous and asynchronous provider errors',async()=>{
  for(const invoke of [()=>{throw new Error('private bearer');},async()=>{throw new Error('private URL');}]){
    await rejects(createSyntheticRailwayTransport({invoke}).describeEnvironment(E));
  }
  const circular={...fixtures.describe_environment}; circular.self=circular;
  await rejects(createSyntheticRailwayTransport({invoke:()=>circular}).describeEnvironment(E));
});

test('Railway transport bounds returned JSON and rejects a late read',async()=>{
  await rejects(createSyntheticRailwayTransport({invoke:()=>({...fixtures.describe_environment,extra:'x'.repeat(262145)})}).describeEnvironment(E));
  let finish;
  const t=createSyntheticRailwayTransport({timeoutMs:10,invoke:()=>new Promise(resolve=>{finish=resolve;})});
  await rejects(t.describeEnvironment(E));
  finish(fixtures.describe_environment);
  await new Promise(resolve=>setImmediate(resolve));
});

test('Railway transport rejects invalid construction and deadlines',()=>{
  for(const timeoutMs of [0,-1,9001,Infinity,1.5,'100']) assert.throws(()=>createSyntheticRailwayTransport({invoke:()=>{},timeoutMs}),{message:blocked});
  assert.throws(()=>createSyntheticRailwayTransport({}),{message:blocked});
});

test('Railway transport rejects lossy JSON normalization before evidence checks',async()=>{
  const base=fixtures.describe_environment;
  for(const result of [
    {...base,staged:NaN},
    {...base,staged:Infinity},
    {...base,staged:{changeCount:undefined}},
    {...base,services:[,]},
    {...base,project:{name:undefined}},
    {...base,project:{[Symbol('scope')]:'foreign'}},
    {...base,staged:{toJSON:()=>null}}
  ]){
    await rejects(createSyntheticRailwayTransport({invoke:()=>result}).describeEnvironment(E));
  }
  const valid={...base,project:{name:'staging',labels:['fixture',null,false,1]}};
  const copy=await createSyntheticRailwayTransport({invoke:()=>valid}).describeEnvironment(E);
  assert.deepEqual(copy,valid);
  assert.notEqual(copy.project,valid.project);
});
