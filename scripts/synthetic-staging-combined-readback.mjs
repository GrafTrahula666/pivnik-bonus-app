import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { acquireSyntheticGitHubReadback } from './synthetic-staging-github-readback.mjs';
import { acquireSyntheticRailwayReadback } from './synthetic-staging-railway-readback.mjs';
import { validateSyntheticClaim } from './synthetic-staging-claim.mjs';

const MAX_WINDOW_MS = 30000;
const SHA = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function requireEvidence(ok, reason) {
  if (!ok) throw new Error('Synthetic combined readback blocked: ' + reason);
}
function withoutTime(value) {
  const { observedAt, ...rest } = value;
  return rest;
}

/**
 * Read-only coordination, not authorization. Only trusted, authenticated,
 * bounded read callbacks may be bound by the operator. No caller-supplied
 * snapshots, target override, journal mutation or deployment callback.
 */
export async function acquireSyntheticCombinedReadback({
  githubReaders, railwayReaders, expectedHead, expectedDeploymentId
} = {}) {
  requireEvidence(typeof expectedHead === 'string' && SHA.test(expectedHead) &&
    typeof expectedDeploymentId === 'string' && UUID.test(expectedDeploymentId),
    'expected head and deployment ID required');
  requireEvidence(typeof githubReaders?.getJson === 'function' &&
    typeof githubReaders.downloadArchive === 'function' &&
    ['describeEnvironment','describeService','environmentStatus','listDeployments'].every(
      k => typeof railwayReaders?.[k] === 'function'), 'trusted readers required');

  const startedAt = Date.now(), started = performance.now();
  function checkWindow() {
    const now = Date.now();
    requireEvidence(Number.isSafeInteger(now) && now >= startedAt &&
      now - startedAt <= MAX_WINDOW_MS && performance.now() - started <= MAX_WINDOW_MS,
      'combined read window exceeded');
    return now;
  }
  async function readRound() {
    let pair;
    try {
      pair = await Promise.all([
        acquireSyntheticGitHubReadback(githubReaders, expectedHead),
        acquireSyntheticRailwayReadback(railwayReaders, expectedDeploymentId)
      ]);
    } catch {
      throw new Error('Synthetic combined readback blocked: provider evidence rejected');
    }
    const now = checkWindow();
    const [git, railway] = pair;
    const times = [git.evidence.observedAt, railway.observedAt];
    requireEvidence(times.every(t => Number.isSafeInteger(t) && t >= startedAt && t <= now),
      'invalid observation time');
    requireEvidence(git.deploymentAuthorized === false && railway.deploymentAuthorized === false &&
      isDeepStrictEqual(git.evidence.target, railway.target) &&
      git.evidence.headSha === expectedHead && railway.expectedDeploymentId === expectedDeploymentId,
      'identity or nonauthorization mismatch');
    return { git, railway };
  }
  async function acquire() {
    const first = await readRound();
    const second = await readRound();
    requireEvidence(first.git.raw.equals(second.git.raw) &&
      first.git.fixtureJobId === second.git.fixtureJobId &&
      isDeepStrictEqual(withoutTime(first.git.evidence), withoutTime(second.git.evidence)),
      'GitHub evidence changed between rounds');
    requireEvidence(isDeepStrictEqual(withoutTime(first.railway), withoutTime(second.railway)),
      'Railway evidence changed between rounds');
    const observedAt = Math.min(startedAt, first.git.evidence.observedAt, first.railway.observedAt,
      second.git.evidence.observedAt, second.railway.observedAt);
    const evidence = { ...second.git.evidence, observedAt,
      expectedDeploymentId: second.railway.expectedDeploymentId, staging: second.railway.staging };
    const raw = Buffer.from(second.git.raw);
    const verifiedAt = checkWindow();
    const claim = validateSyntheticClaim(raw, evidence, verifiedAt);
    requireEvidence(claim.deploymentAuthorized === false, 'claim unexpectedly authorizing');
    checkWindow();
    return { raw, evidence, claim, snapshotId: second.railway.snapshotId,
      fixtureJobId: second.git.fixtureJobId, verifiedAt, deploymentAuthorized: false };
  }
  let timer;
  try {
    return await Promise.race([acquire(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Synthetic combined readback blocked: combined deadline')),
        MAX_WINDOW_MS);
    })]);
  } finally { clearTimeout(timer); }
}
