import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const digest = value => createHash('sha256').update(value).digest('hex');
const sha = 'a'.repeat(40);
const assets = ['app.js', 'index.html', 'styles.css', 'vendor/vk-bridge.js', 'vk-platform.js'];
async function fixture(t) {
  const { verifyVkProductionBundle } = await import('../scripts/verify-vk-production-bundle.mjs');
  const root = mkdtempSync(join(tmpdir(), 'vk-production-binding-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'vendor'));
  const files = assets.map(path => {
    const bytes = Buffer.from('fixture ' + path);
    writeFileSync(join(root, path), bytes);
    return { path, size: bytes.length, sha256: digest(bytes) };
  });
  const manifest = { schemaVersion: 1, kind: 'vk-production-bundle-verification',
    productionArtifact: true, repository: 'GrafTrahula666/pivnik-bonus-app',
    event: 'workflow_dispatch', apiBase: 'https://139.100.238.159.nip.io',
    checkoutSha: sha, headSha: sha, baseSha: null, runId: '123', runAttempt: '2',
    fileCount: files.length, files, bundleManifestSha256: digest(JSON.stringify(files)) };
  const encode = () => Buffer.from(JSON.stringify(manifest));
  const expected = { sha, runId: '123', runAttempt: '2', manifestSha256: digest(encode()) };
  return { root, manifest, expected, verify: () => verifyVkProductionBundle({ root, manifestBytes: encode(), expected }),
    rebind: () => { expected.manifestSha256 = digest(encode()); } };
}

test('matches trusted production manifest and every file', async t => {
  const f = await fixture(t);
  assert.equal(f.verify().fileCount, 5);
});
test('rejects a rewritten manifest even if its own file hashes are consistent', async t => {
  const f = await fixture(t);
  const bytes = Buffer.from('changed');
  writeFileSync(join(f.root, 'app.js'), bytes);
  Object.assign(f.manifest.files[0], { size: bytes.length, sha256: digest(bytes) });
  f.manifest.bundleManifestSha256 = digest(JSON.stringify(f.manifest.files));
  assert.throws(f.verify, /Manifest digest mismatch/);
});
for (const [field, value] of Object.entries({ productionArtifact: false,
  kind: 'vk-fixture-bundle-verification', apiBase: 'https://vk-gateway.example.invalid',
  event: 'pull_request', repository: 'other/repo', checkoutSha: 'b'.repeat(40),
  headSha: 'b'.repeat(40), baseSha: 'b'.repeat(40), runId: '124', runAttempt: '1' })) {
  test('rejects wrong ' + field + ' even with a matching manifest digest', async t => {
    const f = await fixture(t);
    f.manifest[field] = value;
    f.rebind();
    assert.throws(f.verify);
  });
}
for (const change of ['modified', 'missing', 'extra', 'symlink']) {
  test('rejects ' + change + ' bundle entry', async t => {
    const f = await fixture(t);
    if (change === 'modified') writeFileSync(join(f.root, 'app.js'), 'tampered');
    if (change === 'missing') rmSync(join(f.root, 'app.js'));
    if (change === 'extra') writeFileSync(join(f.root, '.unexpected'), 'extra');
    if (change === 'symlink') {
      rmSync(join(f.root, 'app.js'));
      symlinkSync(join(f.root, 'styles.css'), join(f.root, 'app.js'));
    }
    assert.throws(f.verify);
  });
}
test('rejects manifest path traversal and duplicated entries', async t => {
  const f = await fixture(t);
  f.manifest.files[0].path = '../outside';
  f.manifest.bundleManifestSha256 = digest(JSON.stringify(f.manifest.files));
  f.rebind();
  assert.throws(f.verify);
  f.manifest.files[0] = { ...f.manifest.files[1] };
  f.manifest.bundleManifestSha256 = digest(JSON.stringify(f.manifest.files));
  f.rebind();
  assert.throws(f.verify);
});
