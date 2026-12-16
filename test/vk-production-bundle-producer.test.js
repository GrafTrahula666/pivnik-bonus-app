import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/create-vk-production-bundle.py', import.meta.url));
const sha = 'a'.repeat(40);
const apiBase = 'https://139.100.238.159.nip.io';
const digest = data => createHash('sha256').update(data).digest('hex');
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vk-production-producer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'bundle');
  mkdirSync(join(root, 'run'), { recursive: true });
  mkdirSync(join(root, 'vendor'));
  for (const name of ['app.js', 'vk-platform.js', 'account-link.js', 'vendor/vk-bridge.js', 'styles.css', 'loader-fix.css', 'run/index.html']) {
    writeFileSync(join(root, name), 'resolveGatewayInput');
  }
  writeFileSync(join(root, 'index.html'), 'window.__PIVNIK_VK_API_BASE__=' + JSON.stringify(apiBase) + ';');
  const env = { PATH: process.env.PATH, GITHUB_REPOSITORY: 'GrafTrahula666/pivnik-bonus-app',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha,
    RELEASE_SHA: sha, RELEASE_CONFIRM: 'DEPLOY_PIVNIK_PRODUCTION', GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '2', PIVNIK_VK_API_BASE: apiBase };
  const run = (output, changes = {}) => spawnSync('python3', [script, root, output], {
    env: { ...env, ...changes }, encoding: 'utf8', timeout: 10000 });
  return { dir, root, run };
}

test('VK producer: deterministic archive, manifest, and verifier compatibility', async t => {
  const f = fixture(t);
  const a = join(f.dir, 'a'), b = join(f.dir, 'b');
  for (const out of [a, b]) {
    const result = f.run(out);
    assert.equal(result.status, 0, result.stderr);
  }
  const bytes = readFileSync(join(a, 'manifest.json'));
  const archive = readFileSync(join(a, 'bundle.tar.gz'));
  assert.deepEqual(bytes, readFileSync(join(b, 'manifest.json')));
  assert.deepEqual(archive, readFileSync(join(b, 'bundle.tar.gz')));
  assert.deepEqual(JSON.parse(bytes).archive, { name: 'bundle.tar.gz', size: archive.length, sha256: digest(archive) });
  const extracted = join(f.dir, 'extracted');
  mkdirSync(extracted);
  const unpack = spawnSync('tar', ['-xzf', join(a, 'bundle.tar.gz'), '-C', extracted], { encoding: 'utf8' });
  assert.equal(unpack.status, 0, unpack.stderr);
  const { verifyVkProductionBundle } = await import('../scripts/verify-vk-production-bundle.mjs');
  assert.equal(verifyVkProductionBundle({ root: extracted, manifestBytes: bytes,
    expected: { sha, runId: '123', runAttempt: '2', manifestSha256: digest(bytes) } }).fileCount, 8);
  assert.notEqual(f.run(a).status, 0, 'must not overwrite immutable output');
});
for (const [key, value] of Object.entries({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/heads/draft',
  RELEASE_CONFIRM: 'CANCEL', RELEASE_SHA: 'b'.repeat(40), GITHUB_RUN_ATTEMPT: '0',
  PIVNIK_VK_API_BASE: 'https://vk-gateway.example.invalid' })) {
  test('VK producer refuses ' + key, t => {
    const f = fixture(t);
    assert.notEqual(f.run(join(f.dir, 'out'), { [key]: value }).status, 0);
  });
}
for (const bad of ['fixture-origin', 'mixed-config', 'symlink', 'missing', 'forbidden-origin']) {
  test('VK producer rejects ' + bad, t => {
    const f = fixture(t);
    if (bad === 'fixture-origin') writeFileSync(join(f.root, 'app.js'), 'https://vk-gateway.example.invalid');
    if (bad === 'mixed-config') writeFileSync(join(f.root, 'index.html'), 'window.__PIVNIK_VK_API_BASE__=' + JSON.stringify(apiBase) + ';window.__PIVNIK_VK_API_BASE__="https://other.invalid";');
    if (bad === 'symlink') symlinkSync(join(f.root, 'app.js'), join(f.root, 'link.js'));
    if (bad === 'missing') rmSync(join(f.root, 'app.js'));
    if (bad === 'forbidden-origin') writeFileSync(join(f.root, 'run/index.html'), 'https://example.up.railway.app');
    assert.notEqual(f.run(join(f.dir, 'out')).status, 0);
  });
}
