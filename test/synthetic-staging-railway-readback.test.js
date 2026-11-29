import test from 'node:test';
import assert from 'node:assert/strict';
import { acquireSyntheticRailwayReadback } from '../scripts/synthetic-staging-railway-readback.mjs';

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
        stagedChangeCount:0,numReplicas:1,cronSchedule:null,volumeMounts:[],
        source:{image,repo:null,branch:null},latestDeployment:{...deployment}}]},
    describeService:{environment:{...env},service:{id:serviceId,name,state:'live'},staged:null,
      stagedChanges:[],volumes:[],variableNames:['PORT'],domains:{serviceDomains:[],customDomains:[]},
      tcpProxies:[],config:{source:{image},deploy:{healthcheckPath:'/',healthcheckTimeout:60}},
      latestDeployment:{...deployment}},
    environmentStatus:{environment:{...env},pendingWork:[],summary:{totalServices:1,servicesWithIssues:0},
      services:[{serviceId,serviceName:name,state:'online',hasIssues:false,hasVolume:false,isCronJob:false,
        activeDeployments:[{...deployment}],replicaStatus:{running:1,total:1,crashed:0},
        issues:{warningCount:0,criticalCount:0}}]},
    listDeployments:{deployments:[{...deployment,serviceId,environmentId,
      snapshotId:'97cfac59-b736-4832-a0d4-d677f6256471',meta:{image}}]}
  };
  const calls=[];
  const readers=Object.fromEntries(Object.keys(data).map(k=>[k,async args=>{
    calls.push([k,args]); return structuredClone(data[k]);
  }]));
  return {data,readers,calls};
}
test('reads only four pinned endpoints and produces nonauthorizing claim-shaped staging evidence',async()=>{
  const {readers,calls}=setup();
  const before=Date.now();
  const result=await acquireSyntheticRailwayReadback(readers,id);
  assert.deepEqual(result.target,{projectId,environmentId,serviceId});
  assert.equal(result.staging.deploymentId,id);
  assert.equal(result.staging.image,image);
  assert.equal(result.staging.repo,null);
  assert.equal(result.deploymentAuthorized,false);
  assert.ok(result.observedAt>=before && result.observedAt<=Date.now());
  assert.deepEqual(calls,[
    ['describeEnvironment',{projectId,environmentId}],
    ['describeService',{projectId,environmentId,serviceId}],
    ['environmentStatus',{projectId,environmentId,includeSuccessful:true}],
    ['listDeployments',{projectId,environmentId,serviceId,limit:1}]
  ]);
});
test('rejects foreign, incomplete or staged inventory',async()=>{
  for (const change of [
    d=>d.project.id='production',d=>d.environment.name='production',d=>delete d.region,
    d=>delete d.sharedVariableNames,d=>d.services.push(d.services[0]),
    d=>d.staged={},d=>d.buckets.push({}),d=>d.services[0].volumeMounts.push({})
  ]) {
    const {data,readers}=setup(); change(data.describeEnvironment);
    await assert.rejects(acquireSyntheticRailwayReadback(readers,id),/blocked/);
  }
});
test('rejects config/source mismatch, unexpected variable names or missing network readback',async()=>{
  for (const change of [
    d=>d.config.source.branch='main',d=>d.config.source.image='nginx:latest',
    d=>d.config.source.commitSha='a'.repeat(40),d=>d.variableNames.push('SECRET'),
    d=>d.domains=null,d=>d.domains.customDomains.push({}),d=>d.tcpProxies.push({}),
    d=>delete d.stagedChanges,d=>d.config.deploy.healthcheckPath='/other'
  ]) {
    const {data,readers}=setup(); change(data.describeService);
    await assert.rejects(acquireSyntheticRailwayReadback(readers,id),/blocked/);
  }
});
test('rejects pending work, unhealthy replica or competing live deployment',async()=>{
  for (const change of [
    d=>d.pendingWork.push({}),d=>delete d.pendingWork,d=>d.services[0].replicaStatus.running=0,
    d=>d.services[0].activeDeployments.push({id:'other'}),d=>d.services[0].issues.warningCount=1
  ]) {
    const {data,readers}=setup(); change(data.environmentStatus);
    await assert.rejects(acquireSyntheticRailwayReadback(readers,id),/blocked/);
  }
});
test('rejects drift across inventory, detail, runtime and deployment metadata',async()=>{
  for (const change of [
    d=>d.describeEnvironment.services[0].latestDeployment.id='other',
    d=>d.describeService.latestDeployment.id='other',
    d=>d.environmentStatus.services[0].activeDeployments[0].id='other',
    d=>d.listDeployments.deployments[0].id='other',
    d=>d.listDeployments.deployments[0].meta.image='nginx:latest',
    d=>d.listDeployments.deployments[0].meta.commitHash='a'.repeat(40),
    d=>delete d.listDeployments.deployments[0].snapshotId
  ]) {
    const {data,readers}=setup(); change(data);
    await assert.rejects(acquireSyntheticRailwayReadback(readers,id),/blocked/);
  }
});
test('rejects invalid expected ID before any read and sanitizes provider errors',async()=>{
  const {readers,calls}=setup();
  await assert.rejects(acquireSyntheticRailwayReadback(readers,'not-an-id'),/expected deployment ID/);
  assert.equal(calls.length,0);
  readers.describeService=async()=>{throw new Error('provider response with secret marker');};
  await assert.rejects(acquireSyntheticRailwayReadback(readers,id),err=>
    /provider read failed/.test(err.message) && !err.message.includes('secret marker'));
});
