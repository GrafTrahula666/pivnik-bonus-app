import { lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareVkProductionCandidate } from './prepare-vk-production-candidate.mjs';
import { verifyVkProductionBundle } from './verify-vk-production-bundle.mjs';

const repository = 'GrafTrahula666/pivnik-bonus-app';
const api = 'https://api.github.com/repos/' + repository;
const require = (condition, message) => { if (!condition) throw new Error(message); };
const positive = value => Number.isSafeInteger(value) && value > 0;
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const contextName = 'pivnik-vk-approved-context.json';
const manifestName = 'pivnik-vk-approved-manifest.json';

function privateDirectory(path) {
  require(typeof path === 'string' && isAbsolute(path) &&
    lstatSync(path).isDirectory() && realpathSync(path) === resolve(path), 'Invalid isolated runner directory');
}
function absent(path) {
  try { lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  throw new Error('VK handoff destination already exists');
}
function readRegular(path, limit) {
  const stat = lstatSync(path);
  require(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit,
    'Invalid VK handoff file');
  const bytes = readFileSync(path);
  require(bytes.length === stat.size, 'VK handoff file changed during read');
  return bytes;
}
function binding({ workspace, temp, sha, manifestSha256 }) {
  privateDirectory(workspace); privateDirectory(temp);
  require(typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha) && hash(manifestSha256),
    'Invalid trusted VK handoff binding');
  const context = JSON.parse(readRegular(join(temp, contextName), 1024 * 1024));
  const { run, job } = context;
  require(context.sha === sha && context.manifestSha256 === manifestSha256 &&
    run?.repository?.full_name === repository && positive(run.repository.id) &&
    positive(run.id) && positive(run.run_attempt) && run.head_sha === sha &&
    run.head_branch === 'main' && run.event === 'workflow_dispatch' &&
    run.path === '.github/workflows/release-gate.yml' && run.status === 'completed' &&
    run.conclusion === 'success' && positive(job?.id) && job.head_sha === sha &&
    job.run_id === run.id && job.run_attempt === run.run_attempt &&
    job.name === 'Syntax, tests and dependency audit' && job.status === 'completed' &&
    job.conclusion === 'success', 'Invalid approved VK handoff context');
  const config = JSON.parse(readRegular(join(workspace, 'vk-hosting-config.json'), 64 * 1024));
  require(config.static_path === 'vk-hosting-build' && config.app_id === 54694987,
    'Unexpected VK publication target configuration');
  // vk-miniapps-deploy@1.0.2 uses a truthy bundleFile instead of zipping static_path.
  // Do not allow an unchecked archive override in the directory-bound handoff.
  require(!Object.hasOwn(config, 'bundleFile'), 'Unexpected VK publication archive override');
  return { run, job, root: join(workspace, 'vk-hosting-build'),
    manifest: join(temp, manifestName),
    expected: { sha, runId: String(run.id), runAttempt: String(run.run_attempt), manifestSha256 } };
}

async function assertLatest({ fetchImpl = fetch, token }, approved) {
  require(typeof token === 'string' && token.trim(), 'Missing GitHub evidence credential');
  const params = new URLSearchParams({ branch: 'main', event: 'workflow_dispatch',
    head_sha: approved.expected.sha, per_page: '1' });
  const response = await fetchImpl(api + '/actions/workflows/release-gate.yml/runs?' + params, {
    headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json' },
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  require(response.ok, 'Cannot recheck current VK release');
  const { workflow_runs: runs } = await response.json();
  require(Array.isArray(runs) && runs.length === 1, 'Missing or ambiguous current VK release');
  const [run] = runs, previous = approved.run;
  require(run?.id === previous.id && run.run_attempt === previous.run_attempt &&
    run.head_sha === previous.head_sha && run.head_branch === 'main' &&
    run.event === 'workflow_dispatch' && run.path === '.github/workflows/release-gate.yml' &&
    run.status === 'completed' && run.conclusion === 'success' &&
    run.repository?.full_name === repository && run.repository.id === previous.repository.id,
    'VK release evidence changed before publication');
}

// This module has no publication callable or VK credential. The runner must be
// isolated from other writers. The digest is independently supplied by the
// operator from the exact successful Release Gate producer log.
export async function stageVkProductionHandoff(options) {
  const approved = binding(options);
  absent(approved.root); absent(approved.manifest);
  await assertLatest(options, approved);
  const scratch = mkdtempSync(join(options.workspace, '.pivnik-vk-handoff-'));
  let prepared, wroteManifest = false, moved = false;
  try {
    prepared = await prepareVkProductionCandidate({
      fetchImpl: options.fetchImpl, token: options.token, run: approved.run, job: approved.job,
      sha: approved.expected.sha, manifestSha256: approved.expected.manifestSha256, workParent: scratch,
    });
    await assertLatest(options, approved);
    absent(approved.root);
    writeFileSync(approved.manifest, prepared.manifestBytes, { flag: 'wx', mode: 0o600 });
    wroteManifest = true;
    renameSync(prepared.root, approved.root);
    moved = true;
    verifyVkProductionHandoff(options);
    return { artifactId: prepared.artifactId, archiveDigest: prepared.archiveDigest };
  } catch (error) {
    if (moved) rmSync(approved.root, { recursive: true, force: true });
    if (wroteManifest) rmSync(approved.manifest, { force: true });
    throw error;
  } finally {
    try { prepared?.cleanup(); } finally { rmSync(scratch, { recursive: true, force: true }); }
  }
}

export function verifyVkProductionHandoff(options) {
  const approved = binding(options);
  return verifyVkProductionBundle({ root: approved.root,
    manifestBytes: readRegular(approved.manifest, 1024 * 1024), expected: approved.expected });
}

export async function recheckVkProductionHandoff(options) {
  const verified = verifyVkProductionHandoff(options);
  await assertLatest(options, binding(options));
  return verified;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const options = { workspace: process.env.GITHUB_WORKSPACE, temp: process.env.RUNNER_TEMP,
    sha: process.env.RELEASE_SHA, manifestSha256: process.env.VK_MANIFEST_SHA256,
    token: process.env.GH_TOKEN };
  const command = process.argv[2];
  if (process.argv.length !== 3 || !['stage', 'verify', 'verify-live'].includes(command)) {
    throw new Error('Expected stage, verify or verify-live');
  }
  if (command === 'stage') await stageVkProductionHandoff(options);
  else if (command === 'verify-live') await recheckVkProductionHandoff(options);
  else verifyVkProductionHandoff(options);
  console.log('Verified VK candidate handoff: ' + command);
}
