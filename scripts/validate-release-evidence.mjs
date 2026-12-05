#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { parseSyntheticJson } from './synthetic-staging-claim.mjs';
import { verifyRetirementBindingMetadata, verifyRetirementBindingManifest } from './verify-retirement-binding-metadata.mjs';
import { verifyRetirementReportArchive } from './verify-retirement-report-archive.mjs';

const SHA = /^[0-9a-f]{40}$/i;
const HASH = /^[0-9a-f]{64}$/i;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const MAX_DISPATCH_ARCHIVE_BYTES = 64 * 1024;
const MAX_DISPATCH_JSON_BYTES = 4 * 1024;
const REQUIRED_PRODUCTION_STEPS = Object.freeze([
  'Deploy exact commit and verify both production services',
  'Probe production documents and public endpoints',
  'Verify separate Telegram and VK production accounts',
  'Verify signed Telegram and VK production sessions',
]);

function demand(condition, reason) {
  if (!condition) throw new Error('Invalid release evidence: ' + reason);
}
function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}
function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
function date(value) {
  return typeof value === 'string' && UTC.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value.slice(0, 19));
}
function link(value) {
  if (!nonempty(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}
function entries(value, field) {
  demand(Array.isArray(value) && value.length > 0, field + ' must be a nonempty array');
  return value;
}
function same(value, sha, field) {
  demand(typeof value === 'string' && value.toLowerCase() === sha, field + ' SHA mismatch');
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// The dispatch artifact is deliberately tiny and contains exactly one JSON file.
// Parse only the ZIP subset emitted for this file; reject multi-file/ZIP64 archives.
function readDispatchZip(input, expectedName = 'dispatch.json') {
  const zip = Buffer.from(input);
  demand(zip.length >= 22 && zip.length <= MAX_DISPATCH_ARCHIVE_BYTES,
    'GitHub dispatch artifact ZIP size is outside the allowed range');
  let end = -1;
  const lowerBound = Math.max(0, zip.length - 22 - 0xffff);
  for (let offset = zip.length - 22; offset >= lowerBound; offset--) {
    if (zip.readUInt32LE(offset) === 0x06054b50) {
      end = offset;
      break;
    }
  }
  demand(end >= 0, 'GitHub dispatch artifact ZIP end record missing');
  const disk = zip.readUInt16LE(end + 4);
  const centralDisk = zip.readUInt16LE(end + 6);
  const diskEntries = zip.readUInt16LE(end + 8);
  const totalEntries = zip.readUInt16LE(end + 10);
  const centralSize = zip.readUInt32LE(end + 12);
  const centralOffset = zip.readUInt32LE(end + 16);
  const archiveCommentLength = zip.readUInt16LE(end + 20);
  demand(disk === 0 && centralDisk === 0 && diskEntries === 1 && totalEntries === 1 &&
    end + 22 + archiveCommentLength === zip.length &&
    centralOffset + centralSize === end,
    'GitHub dispatch artifact ZIP must contain exactly one supported entry');

  demand(centralOffset + 46 <= end && zip.readUInt32LE(centralOffset) === 0x02014b50,
    'GitHub dispatch artifact ZIP central directory is invalid');
  const flags = zip.readUInt16LE(centralOffset + 8);
  const method = zip.readUInt16LE(centralOffset + 10);
  const expectedCrc = zip.readUInt32LE(centralOffset + 16);
  const compressedSize = zip.readUInt32LE(centralOffset + 20);
  const uncompressedSize = zip.readUInt32LE(centralOffset + 24);
  const nameLength = zip.readUInt16LE(centralOffset + 28);
  const extraLength = zip.readUInt16LE(centralOffset + 30);
  const entryCommentLength = zip.readUInt16LE(centralOffset + 32);
  const startDisk = zip.readUInt16LE(centralOffset + 34);
  const localOffset = zip.readUInt32LE(centralOffset + 42);
  demand(startDisk === 0 &&
    centralOffset + 46 + nameLength + extraLength + entryCommentLength === end,
    'GitHub dispatch artifact ZIP central directory has unexpected entries');
  const name = zip.subarray(centralOffset + 46, centralOffset + 46 + nameLength).toString('utf8');
  demand(name === expectedName, 'GitHub dispatch artifact ZIP entry must be ' + expectedName);
  demand((flags & 0x0001) === 0 && (flags & ~(0x0008 | 0x0800)) === 0 &&
    (method === 0 || method === 8),
    'GitHub dispatch artifact ZIP uses unsupported flags or compression');
  demand(compressedSize <= MAX_DISPATCH_JSON_BYTES * 2 &&
    uncompressedSize > 0 && uncompressedSize <= MAX_DISPATCH_JSON_BYTES,
    'GitHub dispatch artifact JSON exceeds the allowed size');

  demand(localOffset === 0 && localOffset + 30 <= centralOffset && zip.readUInt32LE(localOffset) === 0x04034b50,
    'GitHub dispatch artifact ZIP local header is invalid');
  const localFlags = zip.readUInt16LE(localOffset + 6);
  const localMethod = zip.readUInt16LE(localOffset + 8);
  const localCrc = zip.readUInt32LE(localOffset + 14);
  const localCompressedSize = zip.readUInt32LE(localOffset + 18);
  const localUncompressedSize = zip.readUInt32LE(localOffset + 22);
  const localNameLength = zip.readUInt16LE(localOffset + 26);
  const localExtraLength = zip.readUInt16LE(localOffset + 28);
  const localName = zip.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString('utf8');
  demand(localFlags === flags && localMethod === method &&
    ((flags & 0x0008) !== 0 ||
      (localCrc === expectedCrc && localCompressedSize === compressedSize &&
        localUncompressedSize === uncompressedSize)) &&
    localNameLength === nameLength &&
    localName === name,
    'GitHub dispatch artifact ZIP local and central headers disagree');
  const dataStart = localOffset + 30 + localNameLength + localExtraLength;
  const dataEnd = dataStart + compressedSize;
  demand(dataStart <= dataEnd && dataEnd <= centralOffset,
    'GitHub dispatch artifact ZIP payload bounds are invalid');
  if ((flags & 0x0008) !== 0) {
    // Bit 3 permits a data descriptor, not arbitrary hidden bytes after the
    // compressed payload. Require exactly one 12- or 16-byte descriptor.
    const descriptorSize = centralOffset - dataEnd;
    const signed = descriptorSize === 16;
    demand(descriptorSize === 12 || signed,
      'GitHub dispatch artifact ZIP data descriptor bounds are invalid');
    const descriptorOffset = dataEnd + (signed ? 4 : 0);
    demand((!signed || zip.readUInt32LE(dataEnd) === 0x08074b50) &&
      zip.readUInt32LE(descriptorOffset) === expectedCrc &&
      zip.readUInt32LE(descriptorOffset + 4) === compressedSize &&
      zip.readUInt32LE(descriptorOffset + 8) === uncompressedSize,
      'GitHub dispatch artifact ZIP data descriptor disagrees with central directory');
  } else {
    demand(dataEnd === centralOffset,
      'GitHub dispatch artifact ZIP payload bounds are invalid');
  }
  const compressed = zip.subarray(dataStart, dataEnd);
  let content;
  let consumed = compressed.length;
  try {
    if (method === 0) content = Buffer.from(compressed);
    else {
      const decoded = inflateRawSync(compressed, { maxOutputLength: MAX_DISPATCH_JSON_BYTES, info: true });
      consumed = decoded.engine.bytesWritten;
      content = decoded.buffer;
    }
  } catch {
    demand(false, 'GitHub dispatch artifact ZIP payload is corrupt');
  }
  demand(consumed === compressed.length, 'GitHub dispatch artifact ZIP trailing deflate bytes');
  demand(content.length === uncompressedSize && crc32(content) === expectedCrc,
    'GitHub dispatch artifact ZIP CRC or uncompressed size mismatch');
  return content;
}

async function readBoundedBody(response, limit) {
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.length;
        demand(total <= limit, 'GitHub dispatch artifact archive exceeds the size limit');
        chunks.push(chunk);
      }
    } catch (error) {
      try { await reader.cancel(); } catch {}
      throw error;
    }
    return Buffer.concat(chunks, total);
  }
  demand(typeof response.arrayBuffer === 'function',
    'GitHub dispatch artifact download has no readable body');
  const bytes = Buffer.from(await response.arrayBuffer());
  demand(bytes.length <= limit, 'GitHub dispatch artifact archive exceeds the size limit');
  return bytes;
}

async function downloadEvidenceArchive(api, artifact, headers, fetchImpl, label, maxBytes = MAX_DISPATCH_ARCHIVE_BYTES) {
  // Verify the bytes and the payload, not just the artifact's caller-visible name.
  const archiveUrl = api + '/actions/artifacts/' + artifact.id + '/zip';
  demand(artifact.archive_download_url === archiveUrl &&
    /^sha256:[0-9a-f]{64}$/i.test(artifact.digest || ''),
    'GitHub ' + label + ' artifact archive URL or SHA-256 digest is missing or mismatched');
  // GitHub returns a 302 to a short-lived Azure Blob URL. Never follow
  // it with the GitHub Bearer token or send that token to blob storage.
  const initialArchiveResponse = await fetchImpl(archiveUrl, {
    headers, redirect: 'manual',
  });
  let archiveResponse = initialArchiveResponse;
  if (initialArchiveResponse?.status === 302) {
    const location = initialArchiveResponse.headers?.get?.('location');
    let blobUrl;
    try { blobUrl = new URL(location); } catch {}
    demand(blobUrl?.protocol === 'https:' &&
      !blobUrl.username && !blobUrl.password && !blobUrl.hash &&
      /^[a-z0-9-]+\.blob\.core\.windows\.net$/i.test(blobUrl.hostname) &&
      !blobUrl.port,
      'GitHub ' + label + ' artifact redirect target is not trusted Azure Blob HTTPS');
    // The signed URL authorizes the second request; no GitHub token or
    // automatic further redirects are allowed at the storage endpoint.
    archiveResponse = await fetchImpl(blobUrl.href, { redirect: 'error' });
  }
  demand(archiveResponse?.ok, 'GitHub ' + label + ' artifact download failed for artifactId ' + artifact.id);
  const archive = await readBoundedBody(archiveResponse, maxBytes);
  const archiveSha = createHash('sha256').update(archive).digest('hex');
  demand(archiveSha === artifact.digest.slice(7).toLowerCase(),
    'GitHub ' + label + ' artifact archive SHA-256 mismatch');
  return archive;
}

/** Verify authenticated retirement metadata and the actual two archives for an already verified run/job. */
export async function verifyGithubRetirementArchives({ artifacts, run, job, rulesStepNumber, api, headers, fetchImpl }) {
  verifyRetirementBindingMetadata(artifacts, run, job, rulesStepNumber);
  const bindingArtifact = artifacts.find(item =>
    item.name === 'runtime-retirement-binding-' + run.id + '-' + run.run_attempt);
  const bindingArchive = await downloadEvidenceArchive(api, bindingArtifact, headers, fetchImpl, 'retirement binding');
  demand(bindingArchive.length === bindingArtifact.size_in_bytes,
    'GitHub retirement binding archive size mismatch');
  let bindingManifest;
  try {
    bindingManifest = parseSyntheticJson(readDispatchZip(bindingArchive, 'manifest.json'), MAX_DISPATCH_JSON_BYTES);
  } catch {
    demand(false, 'GitHub retirement binding manifest ZIP or JSON invalid');
  }
  verifyRetirementBindingManifest(bindingManifest, artifacts, run, job);
  const auditArtifact = artifacts.find(item =>
    item.name === 'runtime-retirement-audit-' + run.id + '-' + run.run_attempt);
  const auditArchive = await downloadEvidenceArchive(api, auditArtifact, headers, fetchImpl, 'retirement audit', 1024 * 1024);
  verifyRetirementReportArchive(auditArchive, bindingManifest);
}

function verifyDispatchJson(bytes, run, check, releaseSha) {
  let attestation;
  try {
    // Reject duplicate members and lossy decoding before checking exact inputs.
    attestation = parseSyntheticJson(bytes, MAX_DISPATCH_JSON_BYTES);
  } catch {
    demand(false, 'GitHub dispatch artifact JSON is invalid');
  }
  const expected = {
    schemaVersion: 1,
    repository: 'GrafTrahula666/pivnik-bonus-app',
    event: 'workflow_dispatch',
    runId: run.id,
    runAttempt: check.runAttempt,
    sha: run.head_sha.toLowerCase(),
    ref: 'refs/heads/main',
    releaseSha: releaseSha.toLowerCase(),
    releaseConfirm: 'DEPLOY_PIVNIK_PRODUCTION',
  };
  const expectedKeys = Object.keys(expected).sort();
  demand(object(attestation) &&
    Object.keys(attestation).sort().join('|') === expectedKeys.join('|') &&
    expectedKeys.every(key => attestation[key] === expected[key]),
    'GitHub dispatch artifact content does not match exact workflow run inputs');
}

/**
 * This validates an offline evidence document only. It does not attest that
 * GitHub, Railway, VK or the approver actually produced the claimed evidence.
 * Never use this function as the sole authorization to deploy.
 */
export function validateReleaseEvidence(data) {
  demand(object(data), 'root must be an object');
  demand(data.schemaVersion === 1, 'schemaVersion must equal 1');
  demand(typeof data.releaseSha === 'string' && SHA.test(data.releaseSha), 'releaseSha must be 40 hex characters');
  const sha = data.releaseSha.toLowerCase();
  demand(date(data.createdAt), 'createdAt must be valid UTC');
  demand(object(data.approval), 'approval is required');
  demand(nonempty(data.approval.actor) && date(data.approval.at) && link(data.approval.evidenceUrl), 'approval requires actor, UTC timestamp and HTTPS evidenceUrl');
  demand(Number.isSafeInteger(data.approval.prNumber) && data.approval.prNumber > 0, 'approval requires a positive GitHub PR number');
  // An approval for a different commit must never be reused as release consent.
  same(data.approval.sha, sha, 'approval');

  demand(Date.parse(data.createdAt) >= Date.parse(data.approval.at),
    'manifest cannot be created before release approval');

  // Only the two release-critical workflows are eligible as required evidence.
  // Otherwise a green unrelated workflow could be mislabeled as mandatory.
  const mandatoryChecks = new Set(['Pivnik release gate', 'VK native hosting main parity']);
  const checkNames = new Set();
  const checkRunIds = new Set();
  let approvedGate = false;
  let gateCompletedAt = null;
  for (const check of entries(data.checks, 'checks')) {
    demand(object(check), 'check must be an object');
    demand(nonempty(check.name) && !checkNames.has(check.name), 'check names must be nonempty and unique');
    checkNames.add(check.name);
    same(check.sha, sha, 'check');
    demand(Number.isSafeInteger(check.runId) && check.runId > 0, 'check requires positive GitHub runId');
    // Different required checks cannot reuse one workflow run as independent evidence.
    demand(!checkRunIds.has(check.runId), 'check runIds must be unique');
    checkRunIds.add(check.runId);
    demand(link(check.evidenceUrl), 'check requires HTTPS evidenceUrl');
    // Prevent a manifest from citing a different run (or a generic HTTPS page).
    // This is only a structural check, not a live GitHub API attestation.
    const runUrl = new URL(check.evidenceUrl);
    demand(runUrl.hostname === 'github.com' &&
      runUrl.pathname === '/GrafTrahula666/pivnik-bonus-app/actions/runs/' + check.runId &&
      !runUrl.search && !runUrl.hash,
      'check evidenceUrl must point to its exact GitHub Actions runId');
    demand(typeof check.required === 'boolean', 'check requires explicit required flag');
    demand(!check.required || mandatoryChecks.has(check.name),
      'unknown workflow cannot be marked as a required release check');
    demand(['success', 'skipped'].includes(check.conclusion), 'check conclusion must be success or skipped');
    if (check.conclusion === 'skipped') {
      demand(!check.required && nonempty(check.skipReason), 'required checks cannot be skipped; optional skip requires reason');
    }
    if (check.name === 'VK native hosting main parity') {
      demand(check.required && check.conclusion === 'success' && check.event === 'push',
        'VK main parity must be a required successful push check');
    }
    if (check.name === 'Pivnik release gate') {
      demand(check.required && check.conclusion === 'success' && check.event === 'workflow_dispatch' &&
        check.releaseConfirm === 'DEPLOY_PIVNIK_PRODUCTION' &&
        Number.isSafeInteger(check.runAttempt) && check.runAttempt > 0,
        'common release gate must be an approved successful manual production dispatch with run attempt');
      // A green workflow_dispatch with release_confirm=CANCEL skips production
      // steps. A successful workflow conclusion alone MUST NOT approve release.
      demand(object(check.productionSteps), 'production step results are required');
      demand(Object.keys(check.productionSteps).length === REQUIRED_PRODUCTION_STEPS.length &&
        Object.keys(check.productionSteps).every(name => REQUIRED_PRODUCTION_STEPS.includes(name)),
        'productionSteps must contain exactly the mandatory release workflow steps');
      for (const stepName of REQUIRED_PRODUCTION_STEPS) {
        demand(check.productionSteps[stepName] === 'success',
          'mandatory production step not successful: ' + stepName);
      }
      demand(date(check.completedAt), 'common release gate requires valid UTC completedAt');
      gateCompletedAt = Date.parse(check.completedAt);
      approvedGate = true;
    }
  }
  demand(approvedGate, 'approved Pivnik release gate evidence is mandatory');
  demand(Date.parse(data.createdAt) >= gateCompletedAt,
    'manifest cannot precede completed release gate');

  const artifactNames = new Set();
  for (const artifact of entries(data.artifacts, 'artifacts')) {
    demand(object(artifact) && nonempty(artifact.name) && HASH.test(artifact.sha256 || '') &&
      link(artifact.evidenceUrl), 'each artifact needs a name, SHA-256 and HTTPS evidenceUrl');
    demand(!artifactNames.has(artifact.name), 'artifact names must be unique');
    artifactNames.add(artifact.name);
    same(artifact.sha, sha, 'artifact');
  }

  const targets = new Map();
  const deploymentIds = new Set();
  for (const deployment of entries(data.deployments, 'deployments')) {
    demand(object(deployment) && nonempty(deployment.target) && !targets.has(deployment.target),
      'deployment targets must be nonempty and unique');
    demand(['pivnik-bonus-app', 'vk-native-hosting'].includes(deployment.target),
      'unexpected production deployment target');
    same(deployment.sha, sha, 'deployment');
    demand(deployment.environment === 'production' && nonempty(deployment.deploymentId) &&
      deployment.status === 'success' && date(deployment.deployedAt) && link(deployment.evidenceUrl),
      'production deployment requires ID, success, UTC time and HTTPS evidenceUrl');
    demand(Date.parse(deployment.deployedAt) >= Date.parse(data.approval.at),
      'deployment must follow approval');
    // This workflow performs the deploy itself, so its completion follows deployment.
    demand(Date.parse(deployment.deployedAt) <= gateCompletedAt,
      'release gate cannot finish before its production deployment');
    demand(!deploymentIds.has(deployment.deploymentId), 'production deployment IDs must be unique across targets');
    deploymentIds.add(deployment.deploymentId);
    targets.set(deployment.target, deployment);
  }
  // A manifest with only an unrelated successful deployment is not evidence
  // that the actual PIVNIK production service was released.
  demand(targets.has('pivnik-bonus-app'),
    'pivnik-bonus-app production deployment is mandatory');
  // The mandatory gate step verifies BOTH Railway production services. A
  // PIVNIK-only manifest must not masquerade as complete release evidence.
  demand(targets.has('vk-native-hosting'),
    'vk-native-hosting production deployment is mandatory');
  if (targets.has('vk-native-hosting')) {
    const parity = data.checks.find(item => item.name === 'VK native hosting main parity');
    demand(parity?.required && parity?.conclusion === 'success',
      'VK Hosting publication requires successful mandatory VK parity');
  }

  const smoked = new Set();
  for (const smoke of entries(data.smoke, 'smoke')) {
    demand(object(smoke) && nonempty(smoke.target) && targets.has(smoke.target) && !smoked.has(smoke.target),
      'smoke must reference a unique deployed target');
    smoked.add(smoke.target);
    same(smoke.sha, sha, 'smoke');
    demand(smoke.result === 'passed' && date(smoke.at) && link(smoke.evidenceUrl),
      'smoke requires passed, UTC time and HTTPS evidenceUrl');
    demand(Date.parse(smoke.at) >= Date.parse(targets.get(smoke.target).deployedAt),
      'smoke must occur after deployment');
    // The mandatory smoke steps run inside the same release-gate workflow.
    demand(Date.parse(smoke.at) <= gateCompletedAt,
      'release gate cannot finish before its production smoke');
    demand(Date.parse(data.createdAt) >= Date.parse(smoke.at),
      'createdAt cannot precede smoke evidence');
  }
  demand(smoked.size === targets.size, 'every deployed target must have passing smoke evidence');

  demand(object(data.rollback), 'rollback target is mandatory');
  demand(typeof data.rollback.sha === 'string' && SHA.test(data.rollback.sha) &&
    data.rollback.sha.toLowerCase() !== sha && nonempty(data.rollback.deploymentId) &&
    date(data.rollback.verifiedAt) && link(data.rollback.evidenceUrl),
    'rollback must name a distinct known-good SHA, deployment ID, UTC verification and HTTPS evidence');
  demand(!deploymentIds.has(data.rollback.deploymentId),
    'rollback deployment ID must differ from current production deployments');
  demand(Date.parse(data.rollback.verifiedAt) <= Date.parse(data.approval.at),
    'known-good rollback must be verified before release approval');
  return { releaseSha: sha, checks: checkNames.size, targets: targets.size, artifacts: data.artifacts.length };
}

/**
 * Read-only GitHub attestation for the two declared workflow runs.
 * This is an additional check, NOT an authorization to deploy: GitHub does
 * not attest Railway deployments, independent approval, or rollback.
 * Caller supplies a trusted authenticated fetch implementation.
 */
export async function verifyGithubRuns(data, { fetchImpl, token } = {}) {
  validateReleaseEvidence(data);
  demand(typeof fetchImpl === 'function' && nonempty(token),
    'authenticated GitHub API access is required');
  // Bind approval to GitHub's live PR review state, not a self-authored JSON field.
  const api = 'https://api.github.com/repos/GrafTrahula666/pivnik-bonus-app';
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' };
  const prResponse = await fetchImpl(api + '/pulls/' + data.approval.prNumber, { headers, redirect: 'error' });
  demand(prResponse?.ok, 'GitHub approval PR lookup failed');
  const pr = await prResponse.json();
  // A reviewed PR head is normally NOT the SHA deployed from main: merge,
  // squash and rebase may create a different commit. Attest the deployed SHA
  // against GitHub's final merge_commit_sha, and the review against its head.
  demand(pr.number === data.approval.prNumber &&
    pr.base?.ref === 'main' &&
    typeof pr.merge_commit_sha === 'string' && SHA.test(pr.merge_commit_sha) &&
    pr.merge_commit_sha.toLowerCase() === data.releaseSha.toLowerCase() &&
    typeof pr.head?.sha === 'string' && SHA.test(pr.head.sha) &&
    pr.user?.login && pr.state === 'closed' && pr.merged === true &&
    date(pr.merged_at) && Date.parse(pr.merged_at) >= Date.parse(data.approval.at),
    'GitHub approval PR exact-SHA identity mismatch');
  const reviewsResponse = await fetchImpl(api + '/pulls/' + data.approval.prNumber + '/reviews?per_page=100',
    { headers, redirect: 'error' });
  demand(reviewsResponse?.ok, 'GitHub approval reviews lookup failed');
  const reviews = await reviewsResponse.json();
  demand(Array.isArray(reviews) && reviews.length < 100,
    'GitHub approval reviews incomplete; pagination required');
  const byActor = reviews.filter(review => review.user?.login === data.approval.actor)
    .sort((a, b) => (a.submitted_at || '').localeCompare(b.submitted_at || ''));
  const latest = byActor.at(-1);
  demand(data.approval.actor !== pr.user.login &&
    latest?.state === 'APPROVED' &&
    // GitHub App and automation bot approvals are not human release consent.
    latest.user?.type === 'User' &&
    // GitHub review.commit_id is the reviewed PR HEAD, not the new merge SHA.
    latest.commit_id?.toLowerCase() === pr.head.sha.toLowerCase() &&
    date(latest.submitted_at) &&
    Date.parse(latest.submitted_at) === Date.parse(data.approval.at) &&
    Number.isSafeInteger(latest.id) && latest.id > 0 &&
    typeof latest.html_url === 'string' &&
    latest.html_url === data.approval.evidenceUrl &&
    latest.html_url === 'https://github.com/GrafTrahula666/pivnik-bonus-app/pull/' +
      data.approval.prNumber + '#pullrequestreview-' + latest.id,
    'GitHub independent exact-SHA approval missing, stale or dismissed');
  // GitHub records non-binding reviews from users without repository write access.
  // Require a live, authenticated collaborator permission for the approving actor.
  // A failed/ambiguous lookup must never silently become release authorization.
  const reviewerPermissionResponse = await fetchImpl(api + '/collaborators/' +
    encodeURIComponent(data.approval.actor) + '/permission', { headers, redirect: 'error' });
  demand(reviewerPermissionResponse?.ok,
    'GitHub independent reviewer permission lookup failed');
  const reviewerPermission = await reviewerPermissionResponse.json();
  demand(['write', 'maintain', 'admin'].includes(reviewerPermission?.permission) &&
    reviewerPermission?.user?.login === data.approval.actor,
    'GitHub independent reviewer lacks verified write permission');
  // An independent approval cannot override an outstanding change request
  // from another reviewer. Use each reviewer's latest submitted state.
  // COMMENTED does not clear an earlier CHANGES_REQUESTED review. Only a
  // subsequent APPROVED or DISMISSED review resolves that reviewer's block.
  // Never silently discard malformed submitted reviews: doing so could hide
  // an outstanding CHANGES_REQUESTED from the release decision.
  demand(reviews.every(r => !['CHANGES_REQUESTED', 'APPROVED', 'DISMISSED'].includes(r.state) ||
    (r.user?.login && date(r.submitted_at))),
  'GitHub submitted review identity or timestamp invalid');
  // GitHub review timestamps are commonly only second-precision. If one actor
  // submits conflicting states at the same instant, array order is not proof
  // that an APPROVED superseded CHANGES_REQUESTED or DISMISSED. Fail closed.
  const reviewStatesAtInstant = new Map();
  for (const review of reviews) {
    if (!review.user?.login || !date(review.submitted_at)) continue;
    const key = JSON.stringify([review.user.login, Date.parse(review.submitted_at)]);
    const prior = reviewStatesAtInstant.get(key);
    demand(prior === undefined || prior === review.state,
      'GitHub conflicting same-timestamp reviews have ambiguous approval order');
    reviewStatesAtInstant.set(key, review.state);
  }
  const outstandingChangeRequests = new Set();
  for (const review of [...reviews].filter(r => r.user?.login && date(r.submitted_at))
    .sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at))) {
    if (review.state === 'CHANGES_REQUESTED') outstandingChangeRequests.add(review.user.login);
    if (review.state === 'APPROVED' || review.state === 'DISMISSED')
      outstandingChangeRequests.delete(review.user.login);
  }
  demand(outstandingChangeRequests.size === 0,
    'GitHub outstanding change request blocks independent release approval');
  // Capture only approval-relevant fields. Array ordering is not evidence
  // of a review change; preserve duplicates and compare the sorted tuples.
  const reviewFingerprint = items => JSON.stringify(items.map(review => JSON.stringify([
    review?.id, review?.user?.login, review?.user?.type, review?.state,
    review?.commit_id, review?.submitted_at, review?.html_url,
  ])).sort());
  const initialReviewFingerprint = reviewFingerprint(reviews);
  // A rerun can start after the first run read while jobs/artifacts are being
  // verified. Re-read every required run before returning attested evidence.
  // This detects observed drift, not an atomic snapshot or release approval.
  const runSnapshots = [];
  const runFingerprint = run => JSON.stringify([
    run?.id, run?.head_sha, run?.head_branch, run?.event, run?.status,
    run?.conclusion, run?.run_attempt, run?.path, run?.created_at,
    run?.updated_at, run?.repository?.full_name, run?.html_url,
  ]);
  for (const check of data.checks.filter(item => item.required)) {
    const url = 'https://api.github.com/repos/GrafTrahula666/pivnik-bonus-app/actions/runs/' + check.runId;
    const response = await fetchImpl(url, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
      redirect: 'error',
    });
    demand(response?.ok, 'GitHub run API lookup failed for runId ' + check.runId);
    const run = await response.json();
    demand(run.id === check.runId && run.head_sha?.toLowerCase() === data.releaseSha.toLowerCase() &&
      run.status === 'completed' && run.conclusion === 'success' &&
      run.event === check.event &&
      run.head_branch === 'main' &&
      run.repository?.full_name === 'GrafTrahula666/pivnik-bonus-app' &&
      run.html_url === check.evidenceUrl,
      'GitHub run attestation mismatch for runId ' + check.runId);
    demand(Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0,
      'GitHub run attempt missing or invalid for runId ' + check.runId);
    runSnapshots.push({ url, id: check.runId, fingerprint: runFingerprint(run) });
    if (check.name === 'VK native hosting main parity') {
      // A successful unrelated workflow at this SHA is not VK parity evidence.
      // The real parity workflow is push-triggered on main.
      demand(run.path === '.github/workflows/vk-native-hosting-main-parity.yml' &&
        run.event === 'push',
        'GitHub VK parity workflow identity mismatch');
      // Parity that succeeds only AFTER a production deployment cannot
      // retroactively authorize that earlier deploy. The API's updated_at
      // is a conservative completion bound; ambiguity must fail closed.
      const earliestDeploymentAt = Math.min(...data.deployments.map(
        deployment => Date.parse(deployment.deployedAt)));
      demand(date(run.created_at) && date(run.updated_at) &&
        Date.parse(run.updated_at) >= Date.parse(run.created_at) &&
        Date.parse(run.updated_at) <= earliestDeploymentAt,
        'GitHub VK parity must complete before first production deployment');
    }
    if (check.name === 'Pivnik release gate') {
      // A workflow started before the independent approval cannot inherit that
      // approval retroactively, even if its final result is green.
      demand(date(run.created_at) && Date.parse(run.created_at) >= Date.parse(data.approval.at),
        'GitHub release dispatch predates independent approval');
      demand(run.run_attempt === check.runAttempt &&
        run.path === '.github/workflows/release-gate.yml',
        'GitHub release gate workflow identity or attempt mismatch');
      // The manifest's completedAt is caller-controlled. Never let it extend
      // the release window beyond GitHub's actual run update: otherwise a
      // later deployment of the same SHA could masquerade as gate-owned.
      // updated_at is a conservative provider upper bound, not an exact
      // claim about the last step's completion time.
      demand(date(run.updated_at) &&
        Date.parse(run.updated_at) >= Date.parse(run.created_at) &&
        Date.parse(check.completedAt) <= Date.parse(run.updated_at),
        'GitHub release gate completion exceeds authenticated run timestamp');
      // A run updated after the manifest existed cannot attest that historical manifest.
      // Keep this separate from the job-completion bound: updated_at can lag the job.
      demand(Date.parse(run.updated_at) <= Date.parse(data.createdAt),
        'GitHub release gate run timestamp postdates release manifest creation');
      // The workflow-run REST response may omit inputs. Instead require the
      // immutable artifact uploaded by this exact trusted workflow run. Its
      // name binds the actual dispatch confirmation, release SHA and attempt.
      const artifactsResponse = await fetchImpl(url + '/artifacts?per_page=100', {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
        redirect: 'error',
      });
      demand(artifactsResponse?.ok, 'GitHub dispatch artifact lookup failed for runId ' + check.runId);
      const artifactsData = await artifactsResponse.json();
      demand(Array.isArray(artifactsData.artifacts) &&
        Number.isSafeInteger(artifactsData.total_count) &&
        artifactsData.total_count === artifactsData.artifacts.length,
        'GitHub dispatch artifact listing incomplete for runId ' + check.runId);
      const expectedDispatchArtifact = 'release-dispatch-' + run.id + '-' + check.runAttempt +
        '-DEPLOY_PIVNIK_PRODUCTION-' + data.releaseSha.toLowerCase();
      const dispatchArtifacts = artifactsData.artifacts.filter(artifact =>
        artifact?.name === expectedDispatchArtifact);
      demand(dispatchArtifacts.length === 1,
        'GitHub original production dispatch attestation artifact missing or mismatched');
      const dispatchArtifact = dispatchArtifacts[0];
      demand(Number.isSafeInteger(dispatchArtifact.id) && dispatchArtifact.id > 0 &&
        dispatchArtifact.expired === false &&
        Number.isSafeInteger(dispatchArtifact.size_in_bytes) &&
        dispatchArtifact.size_in_bytes > 0 && dispatchArtifact.size_in_bytes <= MAX_DISPATCH_ARCHIVE_BYTES &&
        dispatchArtifact.workflow_run?.id === run.id &&
        dispatchArtifact.workflow_run?.repository_id === 1304466389 &&
        dispatchArtifact.workflow_run?.head_branch === 'main' &&
        dispatchArtifact.workflow_run?.head_sha?.toLowerCase() === data.releaseSha.toLowerCase() &&
        date(dispatchArtifact.created_at) && date(run.created_at) && date(run.updated_at) &&
        Date.parse(dispatchArtifact.created_at) >= Date.parse(run.created_at) &&
        Date.parse(dispatchArtifact.created_at) <= Date.parse(run.updated_at) &&
        Date.parse(dispatchArtifact.created_at) <= Date.parse(check.completedAt),
        'GitHub original production dispatch attestation artifact identity or chronology mismatch');

      const archive = await downloadEvidenceArchive(api, dispatchArtifact, headers, fetchImpl, 'dispatch');
      const dispatchBytes = readDispatchZip(archive);
      verifyDispatchJson(dispatchBytes, run, check, data.releaseSha);
      // A self-attested approval timestamp must not postdate the real GitHub
      // dispatch. This is only a chronology check, not independent approval.
      demand(date(run.created_at) &&
        Date.parse(run.created_at) >= Date.parse(data.approval.at) &&
        Date.parse(run.created_at) >= Date.parse(pr.merged_at) &&
        Date.parse(run.created_at) <= Date.parse(check.completedAt),
        'GitHub release gate dispatch chronology mismatch');
      // A successful workflow can still skip the production deployment jobs.
      // Bind the manifest's productionSteps to the real GitHub Jobs API.
      const jobsResponse = await fetchImpl(url + '/jobs?per_page=100', {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
        redirect: 'error',
      });
      demand(jobsResponse?.ok, 'GitHub jobs API lookup failed for runId ' + check.runId);
      const jobsData = await jobsResponse.json();
      demand(Array.isArray(jobsData.jobs) &&
        Number.isSafeInteger(jobsData.total_count) &&
        jobsData.total_count === jobsData.jobs.length,
        'GitHub production jobs listing incomplete for runId ' + check.runId);
      // Do not accept a manifest that claims gate completion before GitHub's
      // actual production job completed. Missing timestamps fail closed.
      for (const job of jobsData.jobs) {
        demand(date(job.completed_at) &&
          Date.parse(job.completed_at) >= Date.parse(run.created_at) &&
          Date.parse(job.completed_at) <= Date.parse(check.completedAt),
          'GitHub production job completion chronology mismatch');
      }
      // A green unrelated job must not impersonate the release gate.
      const canonicalJobs = jobsData.jobs.filter(job =>
        job.name === 'Syntax, tests and dependency audit');
      demand(canonicalJobs.length === 1,
        'GitHub canonical release job missing or ambiguous');
      const releaseJob = canonicalJobs[0];
      demand(releaseJob.status === 'completed' &&
        releaseJob.conclusion === 'success' &&
        releaseJob.run_id === check.runId &&
        releaseJob.run_attempt === check.runAttempt &&
        typeof releaseJob.head_sha === 'string' &&
        releaseJob.head_sha.toLowerCase() === data.releaseSha.toLowerCase() &&
        Array.isArray(releaseJob.steps),
        'GitHub canonical release job identity mismatch');
      // A deploy must not be allowed to inherit a green workflow in which
      // the required read-only Railway production secret/scope preflight was
      // skipped or failed. This is the exact gate stage that has blocked real
      // releases; successful deploy/smoke steps alone are insufficient.
      const preflightSteps = releaseJob.steps.filter(step =>
        step.name === 'Verify existing production secrets without changing them');
      const preflight = preflightSteps[0];
      demand(preflightSteps.length === 1 &&
        preflight.status === 'completed' &&
        preflight.conclusion === 'success' &&
        Number.isSafeInteger(preflight.number) &&
        preflight.number > 0,
        'GitHub production secret preflight not verified');
      // The integrated gate also requires authenticated effective main rules.
      // A successful deploy with a skipped/missing rules check cannot serve
      // as evidence that branch protection was checked before the secret read.
      const rulesSteps = releaseJob.steps.filter(step =>
        step.name === 'Verify effective main branch rules before production release');
      const rules = rulesSteps[0];
      demand(rulesSteps.length === 1 &&
        rules.status === 'completed' &&
        rules.conclusion === 'success' &&
        Number.isSafeInteger(rules.number) &&
        rules.number > 0 &&
        rules.number < preflight.number,
        'GitHub effective main rules preflight not verified');
      // A green run without its mandatory retirement evidence is not complete.
      await verifyGithubRetirementArchives({ artifacts: artifactsData.artifacts, run, job: releaseJob,
        rulesStepNumber: rules.number, api, headers, fetchImpl });
      // The mandatory order is owned by this validator, not by the JSON object's
      // caller-controlled key insertion order. Reordering the manifest must not
      // conceal smoke steps executed before deployment.
      // GitHub step numbers encode execution order. A green step from before
      // deployment must never stand in for a post-deploy smoke check.
      let lastProductionStepNumber = preflight.number;
      for (const stepName of REQUIRED_PRODUCTION_STEPS) {
        const matching = releaseJob.steps.filter(step => step.name === stepName);
        const step = matching[0];
        demand(matching.length === 1 &&
          step.status === 'completed' &&
          step.conclusion === 'success' &&
          Number.isSafeInteger(step.number) &&
          step.number > lastProductionStepNumber,
          'GitHub mandatory production step not verified: ' + stepName);
        lastProductionStepNumber = step.number;
      }
    }
  }
  for (const snapshot of runSnapshots) {
    const response = await fetchImpl(snapshot.url, { headers, redirect: 'error' });
    demand(response?.ok, 'GitHub final run read failed for runId ' + snapshot.id);
    const current = await response.json();
    demand(runFingerprint(current) === snapshot.fingerprint,
      'GitHub run changed during evidence verification for runId ' + snapshot.id);
  }
  // Approval and reviewer authorization can also change during artifact reads.
  // Recheck both before reporting success; this is not an atomic snapshot.
  const finalReviewsResponse = await fetchImpl(api + '/pulls/' + data.approval.prNumber + '/reviews?per_page=100',
    { headers, redirect: 'error' });
  demand(finalReviewsResponse?.ok, 'GitHub final approval reviews lookup failed');
  const finalReviews = await finalReviewsResponse.json();
  demand(Array.isArray(finalReviews) && finalReviews.length < 100 &&
    reviewFingerprint(finalReviews) === initialReviewFingerprint,
    'GitHub approval reviews changed during evidence verification');
  const finalPermissionResponse = await fetchImpl(api + '/collaborators/' +
    encodeURIComponent(data.approval.actor) + '/permission', { headers, redirect: 'error' });
  demand(finalPermissionResponse?.ok, 'GitHub final reviewer permission lookup failed');
  const finalPermission = await finalPermissionResponse.json();
  demand(finalPermission?.user?.login === data.approval.actor &&
    finalPermission?.permission === reviewerPermission.permission,
    'GitHub reviewer permission changed during evidence verification');
  return { verifiedRunIds: data.checks.filter(item => item.required).map(item => item.runId) };
}

async function main() {
  demand(process.argv.length === 3, 'usage: node scripts/validate-release-evidence.mjs <manifest.json>');
  const data = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const summary = validateReleaseEvidence(data);
  // A valid JSON manifest alone never proves GitHub Actions ran. Explicit
  // authenticated mode fails closed on missing token, API errors or mismatches.
  // A misspelled OR explicitly empty GitHub flag must not silently downgrade to offline validation.
  demand(!Object.hasOwn(process.env, 'PIVNIK_VERIFY_GITHUB') ||
    process.env.PIVNIK_VERIFY_GITHUB === '1',
    'PIVNIK_VERIFY_GITHUB must equal 1 when set');
  if (process.env.PIVNIK_VERIFY_GITHUB === '1') {
    await verifyGithubRuns(data, { fetchImpl: fetch, token: process.env.GITHUB_TOKEN });
    console.log('Authenticated GitHub workflow runs verified for exact release SHA.');
  }
  // Opt-in, read-only provider check. A syntactically valid manifest alone is
  // never Railway deployment evidence. Unknown flag values fail closed.
  demand(!Object.hasOwn(process.env, 'PIVNIK_VERIFY_RAILWAY') ||
    process.env.PIVNIK_VERIFY_RAILWAY === '1',
    'PIVNIK_VERIFY_RAILWAY must equal 1 when set');
  // A rollback lookup must never silently run in offline mode, nor accept an
  // arbitrary service ID supplied through the environment.
  const rollbackTarget = process.env.PIVNIK_VERIFY_RAILWAY_ROLLBACK_TARGET;
  demand(rollbackTarget === undefined ||
    (process.env.PIVNIK_VERIFY_RAILWAY === '1' &&
     (rollbackTarget === 'pivnik-bonus-app' || rollbackTarget === 'vk-native-hosting' || rollbackTarget === 'both')),
    'PIVNIK_VERIFY_RAILWAY_ROLLBACK_TARGET requires PIVNIK_VERIFY_RAILWAY=1 and an explicit known service');
  if (process.env.PIVNIK_VERIFY_RAILWAY === '1') {
    const { createRailwayDeploymentLookup, verifyCurrentRailwayDeployments,
      verifyRailwayRollbackDeployment, verifyBothRailwayRollbackDeployments } =
      await import('./verify-railway-release-evidence.mjs');
    const lookupDeployment = createRailwayDeploymentLookup({
      token: process.env.RAILWAY_TOKEN,
    });
    const verified = await verifyCurrentRailwayDeployments(data, {
      lookupDeployment,
      lookupActiveDeployment: lookupDeployment.lookupActiveDeployment,
    });
    console.log('Authenticated Railway current active deployment IDs verified: ' + verified.length);
    if (rollbackTarget === 'both') {
      const records = await verifyBothRailwayRollbackDeployments(data, { lookupDeployment });
      console.log('Authenticated Railway historical rollback records verified for both services: ' +
        records.length + ' (rollback rehearsal and artifact retention NOT verified).');
    } else if (rollbackTarget !== undefined) {
      const rollback = await verifyRailwayRollbackDeployment(data, {
        lookupDeployment, target: rollbackTarget,
      });
      console.log('Authenticated Railway historical rollback record verified for ' +
        rollback.target + ' (rollback rehearsal and artifact retention NOT verified).');
    }
  }
  console.log('Release evidence format valid for ' + summary.releaseSha +
    ': ' + summary.checks + ' checks, ' + summary.artifacts +
    ' artifacts, ' + summary.targets + ' deployment targets.');
  console.log('WARNING: format validation does not verify external approval, live SHA or deployment state.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
