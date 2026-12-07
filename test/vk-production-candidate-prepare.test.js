import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareVkProductionCandidate } from '../scripts/prepare-vk-production-candidate.mjs';
import { verifyVkProductionBundle } from '../scripts/verify-vk-production-bundle.mjs';
import { stageVkProductionHandoff, verifyVkProductionHandoff, recheckVkProductionHandoff } from '../scripts/vk-production-handoff.mjs';

const sha = 'a'.repeat(40), repository = 'GrafTrahula666/pivnik-bonus-app';
const apiBase = 'https://139.100.238.159.nip.io';
const producer = fileURLToPath(new URL('../scripts/create-vk-production-bundle.py', import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');
const stepNames = ['Verify existing production secrets without changing them',
  'Build and verify exact production VK artifact', 'Upload immutable production VK candidate',
  'Deploy exact commit and verify both production services'];

function fixture(t, corruptInner = false) {
  const dir = mkdtempSync(join(tmpdir(), 'vk-candidate-prepare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'source'), produced = join(dir, 'produced');
  const workParent = join(dir, 'private'), archivePath = join(dir, 'candidate.zip');
  mkdirSync(join(root, 'run'), { recursive: true });
  mkdirSync(join(root, 'vendor'));
  mkdirSync(workParent, { mode: 0o700 });
  for (const name of ['app.js', 'vk-platform.js', 'account-link.js', 'vendor/vk-bridge.js',
    'styles.css', 'loader-fix.css', 'run/index.html']) {
    writeFileSync(join(root, name), 'resolveGatewayInput');
  }
  writeFileSync(join(root, 'index.html'), 'window.__PIVNIK_VK_API_BASE__=' + JSON.stringify(apiBase) + ';');
  const built = spawnSync('python3', [producer, root, produced], { encoding: 'utf8', timeout: 20000,
    env: { PATH: process.env.PATH, GITHUB_REPOSITORY: repository,
      GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
      GITHUB_SHA: sha, RELEASE_SHA: sha, RELEASE_CONFIRM: 'DEPLOY_PIVNIK_PRODUCTION',
      GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '2', PIVNIK_VK_API_BASE: apiBase } });
  assert.equal(built.status, 0, built.stderr);
  const manifest = readFileSync(join(produced, 'manifest.json'));
  const packed = spawnSync('python3', ['-c', [
    'import pathlib, sys, zipfile',
    'source, output = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])',
    'with zipfile.ZipFile(output, "w") as archive:',
    '    archive.write(source / "manifest.json", "manifest.json")',
    '    data = (source / "bundle.tar.gz").read_bytes()',
    '    archive.writestr("bundle.tar.gz", data + (b"x" if sys.argv[3] == "true" else b""))',
  ].join('\n'), produced, archivePath, String(corruptInner)], { encoding: 'utf8', timeout: 20000 });
  assert.equal(packed.status, 0, packed.stderr);
  const bytes = readFileSync(archivePath);
  const run = { id: 12, run_attempt: 2, head_sha: sha, head_branch: 'main',
    event: 'workflow_dispatch', path: '.github/workflows/release-gate.yml',
    status: 'completed', conclusion: 'success', repository: { full_name: repository, id: 34 } };
  const job = { name: 'Syntax, tests and dependency audit', head_sha: sha, run_id: 12,
    run_attempt: 2, status: 'completed', conclusion: 'success',
    steps: stepNames.map((name, i) => ({ name, number: i + 10, status: 'completed', conclusion: 'success' })) };
  const artifact = { id: 56, name: 'vk-production-bundle-12-2-' + sha,
    expired: false, size_in_bytes: bytes.length, digest: 'sha256:' + hash(bytes),
    workflow_run: { id: 12, repository_id: 34, head_repository_id: 34, head_sha: sha, head_branch: 'main' } };
  const calls = [];
  const f = { run, job, sha, token: 'fixture-token', manifestSha256: hash(manifest), workParent,
    dir, manifest, artifact, calls, bytes };
  f.fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) return new Response(JSON.stringify({ total_count: 1, artifacts: [artifact] }));
    if (calls.length === 2) return new Response(null, { status: 302,
      headers: { location: 'https://fixture.blob.core.windows.net/zip?signature=fake' } });
    if (calls.length === 3) return new Response(f.bytes);
    throw new Error('Unexpected request');
  };
  return f;
}
test('VK candidate preparation: real producer, authenticated mock transport, extraction and independent verifier', async t => {
  const f = fixture(t);
  const prepared = await prepareVkProductionCandidate(f);
  assert.equal(prepared.artifactId, 56);
  assert.equal(prepared.archiveDigest, f.artifact.digest);
  assert.deepEqual(prepared.manifestBytes, f.manifest);
  assert.equal(prepared.fileCount, 8);
  assert.equal(verifyVkProductionBundle({ root: prepared.root, manifestBytes: prepared.manifestBytes,
    expected: { sha, runId: '12', runAttempt: '2', manifestSha256: f.manifestSha256 } }).fileCount, 8);
  assert.equal(existsSync(join(prepared.root, 'manifest.json')), false);
  assert.deepEqual(readdirSync(join(prepared.root, '..')), ['bundle']);
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[2].options.headers, undefined);
  prepared.cleanup();
  prepared.cleanup();
  assert.deepEqual(readdirSync(f.workParent), []);
});
for (const [label, mutate, count, message] of [
  ['malformed trusted digest', f => { f.manifestSha256 = 'invalid'; }, 0, /Invalid trusted manifest digest/],
  ['wrong trusted digest', f => { f.manifestSha256 = 'b'.repeat(64); }, 3, /extraction failed/],
  ['tampered outer bytes', f => { f.bytes = Buffer.alloc(f.bytes.length); }, 3, /digest or size mismatch/],
  ['failed run', f => { f.run.conclusion = 'failure'; }, 0, /Invalid release run/],
  ['skipped production upload', f => { f.job.steps[2].conclusion = 'skipped'; }, 0, /Invalid candidate step evidence/],
]) {
  test('VK candidate preparation rejects ' + label + ' and leaves no output', async t => {
    const f = fixture(t); mutate(f);
    await assert.rejects(() => prepareVkProductionCandidate(f), message);
    assert.equal(f.calls.length, count);
    assert.deepEqual(readdirSync(f.workParent), []);
  });
}
test('VK candidate preparation rejects changed inner archive even with valid outer digest', async t => {
  const f = fixture(t, true);
  await assert.rejects(() => prepareVkProductionCandidate(f), /extraction failed/);
  assert.equal(f.calls.length, 3);
  assert.deepEqual(readdirSync(f.workParent), []);
});
test('VK candidate preparation rejects a symlink work parent before downloading', async t => {
  const f = fixture(t);
  const alias = join(f.dir, 'alias');
  symlinkSync(f.workParent, alias, 'dir');
  await assert.rejects(() => prepareVkProductionCandidate({ ...f, workParent: alias }), /Invalid isolated work parent/);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(readdirSync(f.workParent), []);
});

function handoffFixture(t, { staleAt = 0 } = {}) {
  const f = fixture(t);
  const workspace = join(f.dir, 'workspace'), temp = join(f.dir, 'runner-temp');
  mkdirSync(workspace); mkdirSync(temp);
  f.job.id = 789;
  writeFileSync(join(workspace, 'vk-hosting-config.json'),
    JSON.stringify({ static_path: 'vk-hosting-build', app_id: 54694987 }));
  writeFileSync(join(temp, 'pivnik-vk-approved-context.json'),
    JSON.stringify({ run: f.run, job: f.job, sha, manifestSha256: f.manifestSha256 }));
  let checks = 0;
  const options = { workspace, temp, sha, manifestSha256: f.manifestSha256, token: f.token,
    fetchImpl: async (url, opts) => {
      if (String(url).includes('/actions/workflows/release-gate.yml/runs?')) {
        checks++;
        assert.equal(opts.redirect, 'error');
        assert.equal(opts.headers.authorization, 'Bearer fixture-token');
        return new Response(JSON.stringify({ workflow_runs: [
          { ...f.run, run_attempt: checks === staleAt ? 3 : f.run.run_attempt },
        ] }));
      }
      return f.fetchImpl(url, opts);
    } };
  return { ...f, options, workspace, temp, root: join(workspace, 'vk-hosting-build'),
    checks: () => checks };
}

test('VK workflow handoff stages actual immutable candidate, then rechecks and verifies CLI input', async t => {
  const f = handoffFixture(t);
  assert.equal((await stageVkProductionHandoff(f.options)).artifactId, 56);
  assert.equal(f.checks(), 2);
  assert.equal(f.calls.length, 3);
  assert.equal(verifyVkProductionHandoff(f.options).fileCount, 8);
  assert.equal((await recheckVkProductionHandoff(f.options)).fileCount, 8);
  assert.equal(f.checks(), 3);
  assert.deepEqual(readdirSync(f.workspace).sort(), ['vk-hosting-build', 'vk-hosting-config.json']);
  assert.deepEqual(readdirSync(f.temp).sort(), ['pivnik-vk-approved-context.json', 'pivnik-vk-approved-manifest.json']);
  assert.equal(existsSync(join(f.root, 'manifest.json')), false);
  assert.deepEqual(readFileSync(join(f.temp, 'pivnik-vk-approved-manifest.json')), f.manifest);
});

test('VK handoff rejects stale approval after download and leaves no publishing directory', async t => {
  const f = handoffFixture(t, { staleAt: 2 });
  await assert.rejects(() => stageVkProductionHandoff(f.options), /release evidence changed/);
  assert.equal(f.calls.length, 3);
  assert.deepEqual(readdirSync(f.workspace), ['vk-hosting-config.json']);
  assert.deepEqual(readdirSync(f.temp), ['pivnik-vk-approved-context.json']);
});

test('VK handoff rejects latest approval changing again immediately before publication', async t => {
  const f = handoffFixture(t, { staleAt: 3 });
  await stageVkProductionHandoff(f.options);
  await assert.rejects(() => recheckVkProductionHandoff(f.options), /release evidence changed/);
});

test('VK handoff never replaces an existing build or accepts a different configured target', async t => {
  const f = handoffFixture(t);
  mkdirSync(f.root);
  writeFileSync(join(f.root, 'sentinel'), 'preserve');
  await assert.rejects(() => stageVkProductionHandoff(f.options), /destination already exists/);
  assert.equal(readFileSync(join(f.root, 'sentinel'), 'utf8'), 'preserve');
  rmSync(f.root, { recursive: true });
  writeFileSync(join(f.workspace, 'vk-hosting-config.json'),
    JSON.stringify({ static_path: 'other', app_id: 54694987 }));
  await assert.rejects(() => stageVkProductionHandoff(f.options), /Unexpected VK publication target/);
  assert.equal(f.checks(), 0);
  assert.equal(f.calls.length, 0);
});

test('VK handoff re-verification rejects tampering after preparation and a substituted trusted digest', async t => {
  const f = handoffFixture(t);
  await stageVkProductionHandoff(f.options);
  assert.throws(() => verifyVkProductionHandoff({ ...f.options, manifestSha256: 'b'.repeat(64) }), /Invalid approved VK handoff context/);
  writeFileSync(join(f.root, 'app.js'), 'tampered');
  assert.throws(() => verifyVkProductionHandoff(f.options), /Bundle file list or content mismatch/);
});

test('VK handoff rejects CLI archive override before staging or final verification', async t => {
  const f = handoffFixture(t);
  const configPath = join(f.workspace, 'vk-hosting-config.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const alternate = { ...config, bundleFile: './unchecked.zip' };
  writeFileSync(join(f.workspace, 'unchecked.zip'), 'unapproved archive');
  writeFileSync(configPath, JSON.stringify(alternate));
  await assert.rejects(() => stageVkProductionHandoff(f.options), /Unexpected VK publication archive override/);
  assert.equal(f.checks(), 0);
  assert.equal(f.calls.length, 0);
  assert.equal(existsSync(f.root), false);
  writeFileSync(configPath, JSON.stringify(config));
  await stageVkProductionHandoff(f.options);
  assert.equal(verifyVkProductionHandoff(f.options).fileCount, 8);
  for (const bundleFile of ['./unchecked.zip', '', null]) {
    writeFileSync(configPath, JSON.stringify({ ...config, bundleFile }));
    assert.throws(() => verifyVkProductionHandoff(f.options), /Unexpected VK publication archive override/);
  }
  writeFileSync(configPath, JSON.stringify(config));
  assert.equal(verifyVkProductionHandoff(f.options).fileCount, 8);
});
