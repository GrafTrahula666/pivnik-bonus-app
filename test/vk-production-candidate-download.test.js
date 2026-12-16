import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const sha = 'a'.repeat(40), repository = 'GrafTrahula666/pivnik-bonus-app';
const bytes = Buffer.from('synthetic archive bytes');
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const name = `vk-production-bundle-12-2-${sha}`;
const names = ['Verify existing production secrets without changing them',
  'Build and verify exact production VK artifact', 'Upload immutable production VK candidate',
  'Deploy exact commit and verify both production services'];
const signedUrl = 'https://fixture.blob.core.windows.net/zip?signature=fake';

function fixture() {
  const run = { id: 12, run_attempt: 2, head_sha: sha, head_branch: 'main',
    event: 'workflow_dispatch', path: '.github/workflows/release-gate.yml',
    status: 'completed', conclusion: 'success', repository: { full_name: repository, id: 34 } };
  const job = { name: 'Syntax, tests and dependency audit', head_sha: sha, run_id: 12,
    run_attempt: 2, status: 'completed', conclusion: 'success',
    steps: names.map((name, i) => ({ name, number: i + 10, status: 'completed', conclusion: 'success' })) };
  const artifact = { id: 56, name, expired: false, size_in_bytes: bytes.length, digest,
    workflow_run: { id: 12, repository_id: 34, head_repository_id: 34, head_sha: sha, head_branch: 'main' } };
  const f = { run, job, sha, token: 'fixture-token', listing: { total_count: 1, artifacts: [artifact] },
    artifact, location: signedUrl, bytes, calls: [], listingStatus: 200, downloadStatus: 302 };
  f.fetchImpl = async (url, options) => {
    f.calls.push({ url, options });
    if (f.calls.length === 1) return new Response(JSON.stringify(f.listing), { status: f.listingStatus });
    if (f.calls.length === 2) return new Response(null, { status: f.downloadStatus, headers: { location: f.location } });
    if (f.calls.length === 3) return new Response(f.bytes, { status: 200 });
    throw new Error('Unexpected request');
  };
  return f;
}
async function download(f) {
  const { downloadVkProductionCandidate } = await import('../scripts/download-vk-production-candidate.mjs');
  return downloadVkProductionCandidate(f);
}
test('exact candidate: authenticated API, immutable ID, digest, no token to storage', async () => {
  const f = fixture(), result = await download(f);
  assert.deepEqual(result, { artifactId: 56, digest, zip: bytes });
  assert.equal(new URL(f.calls[0].url).searchParams.get('name'), name);
  assert.equal(f.calls[0].options.redirect, 'error');
  assert.equal(f.calls[1].url, `https://api.github.com/repos/${repository}/actions/artifacts/56/zip`);
  assert.equal(f.calls[1].options.redirect, 'manual');
  assert.equal(f.calls[1].options.headers.authorization, 'Bearer fixture-token');
  assert.equal(f.calls[2].url, signedUrl);
  assert.equal(f.calls[2].options.headers, undefined);
  assert.equal(f.calls[2].options.redirect, 'error');
});
for (const [label, mutate, count] of [
  ['PR run', f => { f.run.event = 'pull_request'; }, 0],
  ['wrong job attempt', f => { f.job.run_attempt = 1; }, 0],
  ['skipped upload', f => { f.job.steps[2].conclusion = 'skipped'; }, 0],
  ['out of order upload', f => { f.job.steps[2].number = 9; }, 0],
  ['duplicate build step', f => { f.job.steps.push(f.job.steps[1]); }, 0],
  ['missing candidate', f => { f.listing = { total_count: 0, artifacts: [] }; }, 1],
  ['duplicate candidate', f => { f.listing.artifacts.push(f.artifact); f.listing.total_count = 2; }, 1],
  ['inconsistent count', f => { f.listing.total_count = 2; }, 1],
  ['fixture name', f => { f.artifact.name = 'vk-fixture-bundle'; }, 1],
  ['prior attempt name', f => { f.artifact.name = name.replace('-12-2-', '-12-1-'); }, 1],
  ['foreign repository', f => { f.artifact.workflow_run.head_repository_id = 99; }, 1],
  ['wrong SHA', f => { f.artifact.workflow_run.head_sha = 'b'.repeat(40); }, 1],
  ['expired', f => { f.artifact.expired = true; }, 1],
  ['missing digest', f => { delete f.artifact.digest; }, 1],
  ['oversized metadata', f => { f.artifact.size_in_bytes = 161 * 1024 * 1024; }, 1],
  ['unauthorized listing', f => { f.listingStatus = 403; }, 1],
  ['unexpected download status', f => { f.downloadStatus = 200; }, 2],
  ['foreign signed URL', f => { f.location = 'https://fixture.blob.core.windows.net.evil.invalid/zip'; }, 2],
  ['non-HTTPS signed URL', f => { f.location = 'http://fixture.blob.core.windows.net/zip'; }, 2],
  ['tampered bytes', f => { f.bytes = Buffer.alloc(bytes.length, 1); }, 3],
  ['truncated bytes', f => { f.bytes = bytes.subarray(1); }, 3],
  ['extra bytes', f => { f.bytes = Buffer.concat([bytes, bytes]); }, 3],
]) {
  test(`reject ${label}`, async () => {
    const f = fixture(); mutate(f);
    await assert.rejects(() => download(f));
    assert.equal(f.calls.length, count);
  });
}
