import { createHash } from 'node:crypto';
import { open, lstat } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';

const TARGET = Object.freeze({
  projectId: '5efb3052-fd66-4a98-a779-cddca688151a',
  environmentId: 'c4f17805-4b95-4602-b119-75fa14190784',
  serviceId: '97569d66-6716-47fd-9a52-53a6b264d237'
});
const REPO = 'GrafTrahula666/pivnik-bonus-app';
const IMAGE = 'docker.io/nginxinc/nginx-unprivileged@sha256:ce7786ca8aeaa99d6633bc65346b2dca33b098d41a1b670dcf78bb8f1489eded';
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const empty = value => Array.isArray(value) && value.length === 0;
const exactTarget = value => value && Object.keys(value).length === 3 &&
  Object.entries(TARGET).every(([key, expected]) => value[key] === expected);
function requireEvidence(ok, reason) {
  if (!ok) throw new Error('Synthetic claim blocked: ' + reason);
}

/** Strict UTF-8 and unambiguous JSON, with a caller-specific bounded byte budget. */
export function parseSyntheticJson(raw, maxBytes) {
  requireEvidence(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 8 * 1024 * 1024 &&
    Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= maxBytes, 'fixture bytes');
  let source, value;
  try {
    source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
    value = JSON.parse(source);
  } catch { throw new Error('Synthetic claim blocked: fixture JSON'); }
  // JSON.parse has validated grammar. Scan complete string tokens, counting
  // member names only (including escaped names), then compare with surviving
  // own keys. Duplicate members necessarily decrease the surviving count.
  let members = 0;
  for (const token of source.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/g)) {
    if (token[1]) members++;
    if (token[2]) {
      const n = Number(token[2]);
      requireEvidence(Number.isFinite(n), 'fixture number');
      // Evidence identifiers and counts are integers. Reject a fractional
      // lexeme rounded to an integer, underflow to zero, or unsafe integers.
      if (Number.isInteger(n)) {
        const [mantissa, exponent = '0'] = token[2].split(/[eE]/);
        const digits = mantissa.replace('-', '').replace('.', '');
        const fraction = (mantissa.split('.')[1] || '').length;
        let significantLength = digits.length;
        while (significantLength > 0 && digits[significantLength - 1] === '0') significantLength--;
        const exactInteger = significantLength === 0 || (n !== 0 &&
          Number(exponent) >= fraction - (digits.length - significantLength));
        requireEvidence(Number.isSafeInteger(n) && exactInteger, 'fixture number');
      }
    }
  }
  let surviving = 0;
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (item === null || typeof item !== 'object') continue;
    if (!Array.isArray(item)) surviving += Object.keys(item).length;
    for (const child of Object.values(item)) pending.push(child);
  }
  requireEvidence(members === surviving, 'fixture members');
  return value;
}

/** The fixture budget stays fixed independently of the GitHub API budget. */
export function parseSyntheticFixture(raw) {
  return parseSyntheticJson(raw, 16384);
}

/**
 * Offline policy for a trusted operator adapter. No network, tokens, deployment
 * or authorization. The caller must independently verify artifact archive,
 * GitHub API evidence and current Railway readbacks; this is not that adapter.
 * Never accept a caller-authored snapshot as release approval.
 */
export function validateSyntheticClaim(raw, evidence, now = Date.now()) {
  requireEvidence(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= 16384, 'fixture bytes');
  requireEvidence(evidence && digest(evidence.fixtureSha256) &&
    createHash('sha256').update(raw).digest('hex') === evidence.fixtureSha256, 'fixture digest');
  const f = parseSyntheticFixture(raw);
  requireEvidence(f?.fixtureOnly === true && f.deploymentAuthorized === false &&
    f.liveRailwayVerified === false && f.repository === REPO && f.pr === 496 &&
    exactTarget(f.targetLabelOnly) && exactTarget(evidence.target), 'fixture scope');
  requireEvidence(['headSha','baseSha','mergeSha','treeSha'].every(k =>
    sha(f[k]) && f[k] === evidence[k]), 'current Git identity');
  requireEvidence(positive(f.releaseRunId) && positive(f.releaseRunAttempt) &&
    positive(f.releaseJobId) && f.checkRunId === f.releaseJobId &&
    ['releaseRunId','releaseRunAttempt','releaseJobId','checkRunId'].every(k =>
      f[k] === evidence[k]) &&
    /^[1-9][0-9]*$/.test(f.fixtureRunId) && typeof f.fixtureRunId === 'string' &&
    /^[1-9][0-9]*$/.test(f.fixtureRunAttempt) && typeof f.fixtureRunAttempt === 'string' &&
    f.fixtureRunId === evidence.fixtureRunId && f.fixtureRunAttempt === evidence.fixtureRunAttempt &&
    f.negativeControlsPassed === 6 && positive(evidence.artifactId), 'run identity or attempt');
  requireEvidence(evidence.releaseConclusion === 'success' && evidence.fixtureConclusion === 'success' &&
    evidence.requiredStepsVerified === 14 && evidence.productionStepsSkipped === 9 &&
    evidence.checkAppId === 15368 && evidence.openDraft === true &&
    evidence.artifactExpired === false, 'CI evidence');
  requireEvidence(Number.isSafeInteger(now) && Number.isSafeInteger(evidence.observedAt) &&
    now >= evidence.observedAt && now - evidence.observedAt <= 30000, 'stale observation');
  const s = evidence.staging;
  requireEvidence(s && s.image === IMAGE && s.repo === null && s.branch === null &&
    s.staged === null && s.serviceCount === 1 && s.state === 'live' &&
    s.status === 'SUCCESS' && typeof s.deploymentId === 'string' &&
    /^[a-f0-9-]{36}$/.test(s.deploymentId) && s.deploymentId === evidence.expectedDeploymentId &&
    Array.isArray(s.variableNames) && s.variableNames.length === 1 && s.variableNames[0] === 'PORT' &&
    ['sharedVariables','volumes','buckets','domains','tcpProxies','pendingWork'].every(k => empty(s[k])),
    'staging isolation or deployment changed');
  // Key deliberately ignores run/artifact ID and prior deployment: reissuing
  // a fixture or changing the active deployment cannot reopen the same head.
  const key = createHash('sha256').update(REPO + ':496:' + TARGET.serviceId + ':' + f.headSha).digest('hex');
  return { key, headSha: f.headSha, target: { ...TARGET }, fixtureSha256: evidence.fixtureSha256,
    artifactId: evidence.artifactId, priorDeploymentId: s.deploymentId, deploymentAuthorized: false };
}

/**
 * Single-host persistent claim, not a distributed lock. The directory must be
 * pre-provisioned, private, trusted, persistent and shared by all local callers.
 * Exclusive creation burns the key even if writing/fsync fails; never delete
 * or automatically retry an ambiguous claim. No deploy function is exposed.
 */
export async function consumeSyntheticClaim(raw, evidence, journalDirectory) {
  const claim = validateSyntheticClaim(raw, evidence);
  requireEvidence(typeof journalDirectory === 'string' && isAbsolute(journalDirectory), 'absolute journal directory required');
  const info = await lstat(journalDirectory);
  requireEvidence(info.isDirectory() && !info.isSymbolicLink() &&
    (info.mode & 0o077) === 0 && (typeof process.getuid !== 'function' || info.uid === process.getuid()),
    'private owned journal required');
  let file;
  try {
    file = await open(join(journalDirectory, claim.key + '.json'), 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Synthetic claim blocked: already consumed');
    throw error;
  }
  try {
    await file.writeFile(JSON.stringify({ ...claim, state: 'consumed-no-deploy', consumedAt: Date.now() }) + '\n');
    await file.sync();
  } finally {
    await file.close();
  }
  const directory = await open(journalDirectory, 'r');
  try { await directory.sync(); } finally { await directory.close(); }
  return claim;
}
