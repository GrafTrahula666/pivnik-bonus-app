import { performance } from 'node:perf_hooks';

const TARGET = Object.freeze({
  projectId: '5efb3052-fd66-4a98-a779-cddca688151a',
  environmentId: 'c4f17805-4b95-4602-b119-75fa14190784',
  serviceId: '97569d66-6716-47fd-9a52-53a6b264d237'
});
const IMAGE = 'docker.io/nginxinc/nginx-unprivileged@sha256:ce7786ca8aeaa99d6633bc65346b2dca33b098d41a1b670dcf78bb8f1489eded';
const NAME = 'release-gate-synthetic-canary';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const empty = value => Array.isArray(value) && value.length === 0;
const one = value => Array.isArray(value) && value.length === 1;
const environmentMatches = value => value?.id === TARGET.environmentId && value.name === 'staging';
function requireReadback(ok, reason) {
  if (!ok) throw new Error('Synthetic Railway readback blocked: ' + reason);
}
function deploymentMatches(value, id) {
  return value?.id === id && value.status === 'SUCCESS';
}
function imageOnly(source) {
  return source?.image === IMAGE && Object.keys(source).every(k =>
    ['image','repo','branch','commitSha'].includes(k)) &&
    ['repo','branch','commitSha'].every(k => source[k] === undefined || source[k] === null);
}


// A pinned image is insufficient if Railway can override its build or entrypoint.
// This allowlist is specific to the observed synthetic canary, not production.
function commandFreeConfig(config) {
  const keysOnly = (value, allowed) => value !== null && typeof value === 'object' &&
    !Array.isArray(value) && Object.keys(value).every(key => allowed.includes(key));
  return keysOnly(config, ['source','build','deploy']) &&
    (config.build === undefined || keysOnly(config.build, ['builder','buildEnvironment'])) &&
    keysOnly(config.deploy, ['healthcheckPath','healthcheckTimeout','useLegacyStacker',
      'ipv6EgressEnabled','runtime','multiRegionConfig']);
}

/**
 * Railway half of the trusted acquisition adapter. The operator must supply
 * authenticated read-only connector callbacks, not caller-authored JSON or
 * arbitrary commands. No target parameter, credentials, mutation or dispatch.
 * This only verifies observed Railway state; GitHub/archive acquisition and
 * the final combined freshness check are separate requirements.
 */
export async function acquireSyntheticRailwayReadback(readers, expectedDeploymentId) {
  requireReadback(typeof expectedDeploymentId === 'string' && UUID.test(expectedDeploymentId), 'expected deployment ID');
  const methods = ['describeEnvironment','describeService','environmentStatus','listDeployments'];
  requireReadback(readers && methods.every(k => typeof readers[k] === 'function'), 'trusted read methods required');
  const observedAt = Date.now();
  const started = performance.now();
  const environment = Object.freeze({ projectId: TARGET.projectId, environmentId: TARGET.environmentId });
  const service = Object.freeze({ ...environment, serviceId: TARGET.serviceId });
  let timer;
  let responses;
  try {
    responses = await Promise.race([
      Promise.all([
        readers.describeEnvironment(environment),
        readers.describeService(service),
        readers.environmentStatus(Object.freeze({ ...environment, includeSuccessful:true })),
        readers.listDeployments(Object.freeze({ ...service, limit:1 }))
      ]),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('read deadline')), 10000);
      })
    ]);
  } catch {
    // Do not leak credentials or arbitrary provider response bodies in errors.
    throw new Error('Synthetic Railway readback blocked: provider read failed or timed out');
  } finally { clearTimeout(timer); }
  requireReadback(performance.now()-started <= 10000 && Date.now() >= observedAt &&
    Date.now()-observedAt <= 10000, 'read window exceeded');
  const [inventory, detail, health, deployments] = responses;
  requireReadback(inventory?.project?.id === TARGET.projectId &&
    environmentMatches(inventory.environment) && inventory.region === null &&
    inventory.staged === null && one(inventory.services) &&
    ['volumes','buckets','sharedVariableNames'].every(k => empty(inventory[k])), 'environment isolation');
  const item = inventory.services[0];
  requireReadback(item?.id === TARGET.serviceId && item.name === NAME && item.state === 'live' &&
    item.stagedChangeCount === 0 && item.numReplicas === 1 && item.cronSchedule === null &&
    empty(item.volumeMounts) && imageOnly(item.source) &&
    item.source.repo === null && item.source.branch === null &&
    deploymentMatches(item.latestDeployment, expectedDeploymentId) && item.latestDeployment.url === null,
    'inventory service or deployment');
  requireReadback(environmentMatches(detail?.environment) && detail.service?.id === TARGET.serviceId &&
    detail.service.name === NAME && detail.service.state === 'live' && detail.staged === null &&
    empty(detail.stagedChanges) && empty(detail.volumes) &&
    one(detail.variableNames) && detail.variableNames[0] === 'PORT' &&
    empty(detail.domains?.serviceDomains) && empty(detail.domains?.customDomains) &&
    empty(detail.tcpProxies) && commandFreeConfig(detail.config) && imageOnly(detail.config?.source) &&
    detail.config.deploy?.healthcheckPath === '/' && detail.config.deploy.healthcheckTimeout === 60 &&
    deploymentMatches(detail.latestDeployment, expectedDeploymentId) && detail.latestDeployment.url === null,
    'service isolation or deployment');
  requireReadback(environmentMatches(health?.environment) && empty(health.pendingWork) &&
    one(health.services) && health.summary?.totalServices === 1 &&
    health.summary.servicesWithIssues === 0, 'health inventory or pending work');
  const runtime = health.services[0];
  requireReadback(runtime?.serviceId === TARGET.serviceId && runtime.serviceName === NAME &&
    runtime.state === 'online' && runtime.hasIssues === false && runtime.hasVolume === false &&
    runtime.isCronJob === false && one(runtime.activeDeployments) &&
    deploymentMatches(runtime.activeDeployments[0], expectedDeploymentId) &&
    runtime.replicaStatus?.running === 1 && runtime.replicaStatus.total === 1 &&
    runtime.replicaStatus.crashed === 0 && runtime.issues?.warningCount === 0 &&
    runtime.issues.criticalCount === 0, 'runtime state or deployment');
  requireReadback(one(deployments?.deployments), 'latest deployment list');
  const latest = deployments.deployments[0];
  requireReadback(deploymentMatches(latest, expectedDeploymentId) &&
    latest.serviceId === TARGET.serviceId && latest.environmentId === TARGET.environmentId &&
    latest.url === null && typeof latest.snapshotId === 'string' && UUID.test(latest.snapshotId) &&
    imageOnly(latest.meta && {image:latest.meta.image, branch:latest.meta.branch,
      commitSha:latest.meta.commitHash, repo:latest.meta.repo}), 'deployment image or identity');
  const regionConfig = detail.config.deploy.multiRegionConfig;
  const regions = item.regions;
  requireReadback(one(regions) && typeof regions[0] === 'string' && regions[0].length > 0 &&
    one(latest.regions) && latest.regions[0] === regions[0] &&
    regionConfig && typeof regionConfig === 'object' && !Array.isArray(regionConfig) &&
    Object.keys(regionConfig).length === 1 && Object.hasOwn(regionConfig, regions[0]) &&
    regionConfig[regions[0]] && Object.keys(regionConfig[regions[0]]).length === 1 &&
    regionConfig[regions[0]].numReplicas === 1, 'region or configured replica mismatch');
  // observedAt is the START of acquisition, not an optimistic completion time.
  // The combined adapter must use the oldest GitHub/Railway observation.
  return { target: { ...TARGET }, expectedDeploymentId, observedAt,
    staging: { image: item.source.image, repo: item.source.repo, branch: item.source.branch,
      staged: inventory.staged, serviceCount: inventory.services.length, state:item.state,
      status:latest.status, deploymentId:latest.id, variableNames:[...detail.variableNames],
      sharedVariables:[...inventory.sharedVariableNames], volumes:[...inventory.volumes],
      buckets:[...inventory.buckets], domains:[...detail.domains.serviceDomains,...detail.domains.customDomains],
      tcpProxies:[...detail.tcpProxies], pendingWork:[...health.pendingWork] },
    // Keep a detached config snapshot for the combined adapter's two-round comparison.
    // It is not part of the outward claim or its staging projection.
    configuration: structuredClone(detail.config),
    snapshotId: latest.snapshotId, deploymentAuthorized:false };
}
