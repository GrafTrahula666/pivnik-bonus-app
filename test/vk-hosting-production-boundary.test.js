import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflowUrl = new URL('../.github/workflows/vk-native-hosting-production.yml', import.meta.url);
const apiOrigin = 'https://139.100.238.159.nip.io';
const assets = ['app.js', 'vk-platform.js', 'vendor/vk-bridge.js', 'styles.css'];

async function shellStep(name) {
  const source = await readFile(workflowUrl, 'utf8');
  const start = source.indexOf('      - name: ' + name + '\n');
  assert.notEqual(start, -1);
  const next = source.indexOf('\n      - name: ', start + 1);
  const step = source.slice(start, next < 0 ? undefined : next);
  const run = step.indexOf('\n        run: |\n');
  assert.notEqual(run, -1);
  return step.slice(run + '\n        run: |\n'.length)
    .split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');
}

async function runBoundary({ stage, forbidden = '', htmlAsset = '', grepError = false, staleAsset = '' }) {
  const root = await mkdtemp(join(tmpdir(), 'vk-boundary-'));
  try {
    const bundle = join(root, 'vk-hosting-build');
    const dir = join(root, 'readback');
    await mkdir(join(bundle, 'vendor'), { recursive: true });
    await mkdir(dir);
    const html = '<html>' + apiOrigin + forbidden + '</html>\n';
    await writeFile(join(bundle, 'index.html'), html);
    await writeFile(join(dir, 'index.html'), html + (staleAsset === 'index.html' ? '<!-- stale -->' : ''));
    await writeFile(join(dir, 'index.headers'), 'content-type: text/html\r\n');
    for (const asset of assets) {
      await writeFile(join(bundle, asset), asset === htmlAsset ? '<!doctype html><html></html>' : 'resolveGatewayInput\n');
    }
    let body;
    if (stage === 'build') {
      body = await shellStep('Verify bundle boundaries');
    } else {
      const smoke = await shellStep('Wait for VK Hosting propagation and verify production');
      const target = smoke.indexOf('\ntarget=');
      const firstCheck = smoke.indexOf("\ngrep -Eiq '^content-type:");
      const loopStart = smoke.indexOf('\nfor asset in ', firstCheck);
      const end = smoke.indexOf('\ncors=', loopStart);
      assert.ok(target > 0 && firstCheck > target && loopStart > firstCheck && end > loopStart);
      // Exercise the real validation; substitute readback transport only.
      // The new helper returns the HTTP status on stdout, just like production.
      body = smoke.slice(0, target) + smoke.slice(firstCheck, loopStart) +
        '\nreadback() { local asset="${1#"$base/"}"; cp "vk-hosting-build/$asset" "$2" || return 1; if [[ "$asset" == "$STALE_ASSET" ]]; then printf "\\n/* stale */\\n" >> "$2" || return 1; fi; printf 200; }\n' +
        smoke.slice(loopStart, end);
    }
    const prelude = grepError ? `grep() {
      if [[ "$*" == *up.railway.app* ]]; then return 2; fi
      command grep "$@"
    }\n` : '';
    const result = spawnSync('bash', ['-c', prelude + body], {
      cwd: root, env: { ...process.env, dir, base: 'https://fixture.invalid', STALE_ASSET: staleAsset }, encoding: 'utf8', timeout: 5000,
    });
    assert.ifError(result.error);
    return result;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

for (const stage of ['build', 'readback']) {
  test(`VK ${stage}: clean content passes`, async () => {
    const result = await runBoundary({ stage });
    assert.equal(result.status, 0, result.stderr);
  });
  for (const forbidden of ['up.railway.app', 'telegram.org/js/telegram-web-app.js', ...(stage === 'build' ? ['vercel.app'] : [])]) {
    test(`VK ${stage}: rejects ${forbidden}`, async () => {
      const result = await runBoundary({ stage, forbidden });
      assert.notEqual(result.status, 0, 'forbidden content was accepted');
    });
  }
  test(`VK ${stage}: grep failure cannot masquerade as an absent pattern`, async () => {
    const result = await runBoundary({ stage, grepError: true });
    assert.notEqual(result.status, 0, 'failed scan was accepted');
  });
}
for (const htmlAsset of assets) {
  test(`VK readback: rejects HTML served in place of ${htmlAsset}`, async () => {
    const result = await runBoundary({ stage: 'readback', htmlAsset });
    assert.notEqual(result.status, 0, 'HTML fallback was accepted as an asset');
  });
}

for (const staleAsset of ['index.html', ...assets]) {
  test(`VK readback: rejects nonidentical ${staleAsset}`, async () => {
    const result = await runBoundary({ stage: 'readback', staleAsset });
    assert.notEqual(result.status, 0, 'nonidentical content was accepted');
  });
}
