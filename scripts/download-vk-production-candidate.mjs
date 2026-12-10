import { createHash } from 'node:crypto';

const repository = 'GrafTrahula666/pivnik-bonus-app';
const api = `https://api.github.com/repos/${repository}`;
const maxBytes = 160 * 1024 * 1024;
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const require = (condition, message) => { if (!condition) throw new Error(message); };

// Read-only transport, not release approval. The caller must independently verify
// all release evidence, including dispatch and retirement archives, and recheck
// the latest approved attempt before use. Returned ZIP is not yet a safe bundle.
export async function downloadVkProductionCandidate({ fetchImpl = fetch, run, job, sha, token }) {
  require(typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha) &&
    typeof token === 'string' && token.trim().length > 0, 'Invalid candidate context');
  require(run?.repository?.full_name === repository && positiveId(run.repository.id) &&
    positiveId(run.id) && positiveId(run.run_attempt) && run.head_sha === sha &&
    run.head_branch === 'main' && run.event === 'workflow_dispatch' &&
    run.path === '.github/workflows/release-gate.yml' && run.status === 'completed' &&
    run.conclusion === 'success', 'Invalid release run');
  require(job?.name === 'Syntax, tests and dependency audit' && job.head_sha === sha &&
    job.run_id === run.id && job.run_attempt === run.run_attempt &&
    job.status === 'completed' && job.conclusion === 'success', 'Invalid release job');
  const names = ['Verify existing production secrets without changing them',
    'Build and verify exact production VK artifact', 'Upload immutable production VK candidate',
    'Deploy exact commit and verify both production services'];
  let previous = 0;
  for (const name of names) {
    const found = job.steps?.filter(step => step.name === name);
    require(found?.length === 1 && found[0].status === 'completed' &&
      found[0].conclusion === 'success' && positiveId(found[0].number) &&
      found[0].number > previous, 'Invalid candidate step evidence');
    previous = found[0].number;
  }
  const name = `vk-production-bundle-${run.id}-${run.run_attempt}-${sha}`;
  const query = new URLSearchParams({ name, per_page: '100' });
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' };
  const signal = AbortSignal.timeout(60_000);
  const list = await fetchImpl(`${api}/actions/runs/${run.id}/artifacts?${query}`, {
    headers, redirect: 'error', signal,
  });
  require(list.status === 200, 'Candidate listing failed');
  const { total_count, artifacts } = await list.json();
  require(total_count === 1 && Array.isArray(artifacts) && artifacts.length === 1,
    'Missing or ambiguous candidate artifact');
  const [artifact] = artifacts;
  const bound = artifact?.workflow_run;
  require(artifact?.name === name && artifact.expired === false && positiveId(artifact.id) &&
    positiveId(artifact.size_in_bytes) && artifact.size_in_bytes <= maxBytes &&
    typeof artifact.digest === 'string' && /^sha256:[0-9a-f]{64}$/.test(artifact.digest) &&
    bound?.id === run.id && bound.repository_id === run.repository.id &&
    bound.head_repository_id === run.repository.id && bound.head_sha === sha &&
    bound.head_branch === 'main', 'Invalid candidate artifact metadata');
  const first = await fetchImpl(`${api}/actions/artifacts/${artifact.id}/zip`, {
    headers, redirect: 'manual', signal,
  });
  require(first.status === 302, 'Invalid candidate download response');
  const location = new URL(first.headers.get('location') || '');
  require(location.protocol === 'https:' && !location.username && !location.password &&
    !location.port && (/^[a-z0-9-]+\.blob\.core\.windows\.net$/.test(location.hostname) ||
    /^[a-z0-9-]+\.actions\.githubusercontent\.com$/.test(location.hostname) ||
    location.hostname === 'objects.githubusercontent.com'), 'Invalid candidate download origin');
  // Signed storage URL: do not forward the GitHub credential or follow redirects.
  const response = await fetchImpl(location.href, { redirect: 'error', signal });
  require(response.status === 200 && response.body, 'Candidate download failed');
  const reader = response.body.getReader(), chunks = [], hash = createHash('sha256');
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      require(length <= artifact.size_in_bytes, 'Candidate archive exceeds declared size');
      const bytes = Buffer.from(value);
      hash.update(bytes);
      chunks.push(bytes);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  require(length === artifact.size_in_bytes && `sha256:${hash.digest('hex')}` === artifact.digest,
    'Candidate archive digest or size mismatch');
  return { artifactId: artifact.id, digest: artifact.digest, zip: Buffer.concat(chunks, length) };
}
