import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const digest = value => createHash('sha256').update(value).digest('hex');
const repository = 'GrafTrahula666/pivnik-bonus-app';
const productionApiBase = 'https://139.100.238.159.nip.io';
const sha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[1-9][0-9]*$/.test(value);

// Offline byte verifier ONLY. expected must come from independently authenticated
// successful release evidence, never from the bundle or its manifest itself.
// This does not authorize deployment or prevent changes after verification.
export function verifyVkProductionBundle({ root, manifestBytes, expected }) {
  assert.ok(expected && sha(expected.sha) && id(expected.runId) &&
    id(expected.runAttempt) && hash(expected.manifestSha256), 'Invalid trusted binding');
  assert.ok(Buffer.isBuffer(manifestBytes) && manifestBytes.length > 0 &&
    manifestBytes.length <= 1024 * 1024, 'Invalid manifest bytes');
  assert.equal(digest(manifestBytes), expected.manifestSha256, 'Manifest digest mismatch');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.kind, 'vk-production-bundle-verification');
  assert.equal(manifest.productionArtifact, true);
  assert.equal(manifest.repository, repository);
  assert.equal(manifest.event, 'workflow_dispatch');
  assert.equal(manifest.apiBase, productionApiBase);
  assert.equal(manifest.checkoutSha, expected.sha);
  assert.equal(manifest.headSha, expected.sha);
  assert.equal(manifest.baseSha, null);
  assert.equal(manifest.runId, expected.runId);
  assert.equal(manifest.runAttempt, expected.runAttempt);
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0 &&
    manifest.files.length <= 10000, 'Invalid file list');
  assert.equal(manifest.fileCount, manifest.files.length);
  assert.equal(digest(JSON.stringify(manifest.files)), manifest.bundleManifestSha256);
  assert.ok(lstatSync(root).isDirectory(), 'Bundle root must be a real directory');
  const actual = [];
  function visit(relative = '') {
    for (const name of readdirSync(join(root, relative))) {
      assert.ok(name !== '.' && name !== '..' && !/[\\\x00-\x1f\x7f]/.test(name), 'Unsafe bundle path');
      const path = relative ? relative + '/' + name : name;
      const full = join(root, path);
      const stat = lstatSync(full);
      if (stat.isDirectory()) visit(path);
      else {
        assert.ok(stat.isFile(), 'Non-regular bundle entry');
        assert.ok(actual.length < 10000, 'Too many bundle files');
        const bytes = readFileSync(full);
        assert.equal(bytes.length, stat.size, 'Bundle size changed while reading');
        actual.push({ path, size: bytes.length, sha256: digest(bytes) });
      }
    }
  }
  visit();
  actual.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  assert.deepEqual(actual, manifest.files, 'Bundle file list or content mismatch');
  for (const path of ['index.html', 'app.js', 'vk-platform.js', 'vendor/vk-bridge.js', 'styles.css']) {
    assert.ok(actual.some(file => file.path === path && file.size > 0), 'Missing required VK asset');
  }
  return { fileCount: actual.length, bundleManifestSha256: manifest.bundleManifestSha256 };
}
