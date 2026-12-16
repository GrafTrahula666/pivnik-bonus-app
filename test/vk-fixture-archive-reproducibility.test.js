import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const workflow = readFileSync(new URL('../.github/workflows/release-gate.yml', import.meta.url), 'utf8');
const block = workflow.match(/          # Archive only manifest-listed fixture bytes, rechecking every digest before upload\.\n          python3 - <<'PY'\n([\s\S]*?)\n          PY(?:\n|$)/);
assert.ok(block, 'missing actual VK fixture archive Python block');
const archiveSource = block[1].split('\n').map(line => line.slice(10)).join('\n');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(dir) {
  const root = join(dir, 'vk-hosting-build');
  mkdirSync(join(root, 'assets'), { recursive: true });
  const entries = [
    ['assets/sample.bin', Buffer.from([0, 1, 2, 255])],
    ['index.html', Buffer.from('<html>fixture only</html>\n')],
  ];
  const files = entries.map(([path, bytes]) => {
    writeFileSync(join(root, path), bytes);
    return { path, size: bytes.length, sha256: digest(bytes) };
  });
  return { productionArtifact: false, fixtureApiBase: 'https://vk-gateway.example.invalid', fileCount: files.length, files };
}

function archive(dir, manifest, runId, clock) {
  const output = join(dir, `pivnik-vk-evidence-${runId}-1`);
  mkdirSync(output);
  const manifestPath = join(output, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest));
  // Exercise the real workflow source at two distinct simulated wall clocks.
  const run = spawnSync('python3', ['-c', `import time\ntime.time = lambda: ${clock}\n` + archiveSource], {
    cwd: dir, encoding: 'utf8', timeout: 30000,
    env: { PATH: process.env.PATH, RUNNER_TEMP: dir, GITHUB_RUN_ID: String(runId), GITHUB_RUN_ATTEMPT: '1' },
  });
  return { run, output, manifestPath };
}

test('CI-01: VK fixture archive is byte-reproducible across different runner clocks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pivnik-vk-repro-'));
  try {
    const manifest = fixture(dir);
    const results = [archive(dir, manifest, 1, 1700000000), archive(dir, manifest, 2, 1800000000)];
    const bytes = results.map(({ run, output, manifestPath }) => {
      assert.equal(run.status, 0, run.stderr || String(run.error || ''));
      const data = readFileSync(join(output, 'bundle.tar.gz'));
      const report = JSON.parse(readFileSync(manifestPath, 'utf8'));
      assert.deepEqual(report.files, manifest.files);
      assert.equal(report.productionArtifact, false);
      assert.deepEqual(report.archive, { name: 'bundle.tar.gz', size: data.length, sha256: digest(data) });
      return data;
    });
    assert.deepEqual(gunzipSync(bytes[0]), gunzipSync(bytes[1]), 'uncompressed TAR must agree');
    assert.equal(digest(bytes[0]), digest(bytes[1]), 'GZIP bytes must agree');
    assert.deepEqual(bytes[0], bytes[1]);
    assert.equal(bytes[0].readUInt32LE(4), 0, 'GZIP MTIME must be fixed');
    assert.equal(bytes[0][3] & 8, 0, 'GZIP filename must not depend on runner metadata');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CI-01: VK fixture archive still refuses changed bytes before recording an archive digest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pivnik-vk-repro-tamper-'));
  try {
    const manifest = fixture(dir);
    writeFileSync(join(dir, 'vk-hosting-build', 'index.html'), 'changed');
    const { run, manifestPath } = archive(dir, manifest, 1, 1700000000);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Bundle changed after verification/);
    assert.equal(JSON.parse(readFileSync(manifestPath, 'utf8')).archive, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
