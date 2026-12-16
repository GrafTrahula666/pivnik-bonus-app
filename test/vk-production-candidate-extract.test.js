import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyVkProductionBundle } from '../scripts/verify-vk-production-bundle.mjs';

const script = fileURLToPath(new URL('../scripts/extract-vk-production-candidate.py', import.meta.url));
const producer = fileURLToPath(new URL('../scripts/create-vk-production-bundle.py', import.meta.url));
const sha = 'a'.repeat(40), apiBase = 'https://139.100.238.159.nip.io';
const digest = data => createHash('sha256').update(data).digest('hex');
const python = (args, env = process.env) => spawnSync('python3', args, { env, encoding: 'utf8', timeout: 20000 });
const mutate = String.raw`
import gzip, hashlib, io, json, stat, sys, tarfile, zipfile
from pathlib import Path
source, target, variant = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
manifest = (source / 'manifest.json').read_bytes()
archive = (source / 'bundle.tar.gz').read_bytes()
obj = json.loads(manifest)
if variant.startswith('tar-'):
    raw = io.BytesIO()
    with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as old, tarfile.open(fileobj=raw, mode='w') as new:
        for member in old:
            data = old.extractfile(member).read()
            if member.name == 'app.js':
                if variant == 'tar-missing': continue
                if variant == 'tar-traversal': member.name = '../escape.js'
                if variant == 'tar-absolute': member.name = '/escape.js'
                if variant in ('tar-symlink', 'tar-hardlink'):
                    member.type = tarfile.SYMTYPE if variant == 'tar-symlink' else tarfile.LNKTYPE
                    member.linkname, member.size = '../escape.js', 0
                    new.addfile(member)
                    continue
                if variant == 'tar-content': data = b'x' * len(data)
                if variant == 'tar-size': data += b'x'; member.size = len(data)
                if variant == 'tar-duplicate': new.addfile(member, io.BytesIO(data))
            new.addfile(member, io.BytesIO(data))
        if variant == 'tar-extra':
            extra = tarfile.TarInfo('extra.js'); extra.size = 1
            new.addfile(extra, io.BytesIO(b'x'))
    expanded = raw.getvalue()
    if variant == 'tar-trailing': expanded += b'not padding'
    if variant == 'tar-limit': expanded += b'\0' * (144 * 1024 * 1024)
    archive = gzip.compress(expanded)
    obj['archive'] = dict(name='bundle.tar.gz', size=len(archive), sha256=hashlib.sha256(archive).hexdigest())
    manifest = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode() + b'\n'
elif variant == 'manifest-identity':
    obj['runAttempt'] = '3'; manifest = json.dumps(obj).encode()
elif variant == 'manifest-duplicate-key':
    manifest = b'{"schemaVersion":1,' + manifest[1:]
elif variant == 'manifest-archive':
    obj['archive']['sha256'] = 'b' * 64; manifest = json.dumps(obj).encode()
elif variant == 'manifest-traversal':
    obj['files'][0]['path'] = '../escape.js'; manifest = json.dumps(obj).encode()
with zipfile.ZipFile(target, 'w') as z:
    if variant == 'zip-symlink':
        member = zipfile.ZipInfo('manifest.json'); member.create_system = 3
        member.external_attr = (stat.S_IFLNK | 0o777) << 16
        z.writestr(member, manifest)
    else: z.writestr('manifest.json', manifest)
    z.writestr('bundle.tar.gz', archive)
    if variant == 'zip-extra': z.writestr('../escape.js', 'x')
    if variant == 'zip-duplicate': z.writestr('manifest.json', manifest)
print(hashlib.sha256(manifest).hexdigest())
`;

function fixture(t, variant = 'valid') {
  const dir = mkdtempSync(join(tmpdir(), 'vk-candidate-extract-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'input'), source = join(dir, 'candidate'), zip = join(dir, 'candidate.zip');
  mkdirSync(join(root, 'run'), { recursive: true }); mkdirSync(join(root, 'vendor'));
  for (const name of ['app.js', 'vk-platform.js', 'account-link.js', 'vendor/vk-bridge.js', 'styles.css', 'loader-fix.css', 'run/index.html', 'ё.js']) {
    writeFileSync(join(root, name), 'resolveGatewayInput');
  }
  writeFileSync(join(root, 'index.html'), 'window.__PIVNIK_VK_API_BASE__=' + JSON.stringify(apiBase) + ';');
  const built = python([producer, root, source], { PATH: process.env.PATH, GITHUB_REPOSITORY: 'GrafTrahula666/pivnik-bonus-app',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha,
    RELEASE_SHA: sha, RELEASE_CONFIRM: 'DEPLOY_PIVNIK_PRODUCTION', GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '2', PIVNIK_VK_API_BASE: apiBase });
  assert.equal(built.status, 0, built.stderr);
  const packed = python(['-c', mutate, source, zip, variant]);
  assert.equal(packed.status, 0, packed.stderr);
  const manifestSha = packed.stdout.trim(), output = join(dir, 'output');
  const args = [script, zip, output, sha, '123', '2', digest(readFileSync(zip)), manifestSha];
  return { dir, output, source, manifestSha, args, run: () => python(args) };
}

test('VK candidate extract: producer round trip and independent Node verifier', t => {
  const f = fixture(t), result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const manifestBytes = readFileSync(join(f.source, 'manifest.json'));
  assert.equal(verifyVkProductionBundle({ root: f.output, manifestBytes,
    expected: { sha, runId: '123', runAttempt: '2', manifestSha256: f.manifestSha } }).fileCount, 9);
  assert.notEqual(f.run().status, 0, 'must not reuse the output');
});
for (const [variant, message] of Object.entries({
  'zip-extra': 'Unexpected ZIP members', 'zip-duplicate': 'Unexpected ZIP members', 'zip-symlink': 'Unsafe ZIP member',
  'manifest-identity': 'Invalid manifest identity', 'manifest-duplicate-key': 'Duplicate manifest key',
  'manifest-archive': 'Inner archive digest or size mismatch', 'manifest-traversal': 'Unsafe bundle path',
  'tar-traversal': 'Unsafe bundle path', 'tar-absolute': 'Unsafe bundle path', 'tar-symlink': 'Unsafe or unexpected tar member',
  'tar-hardlink': 'Unsafe or unexpected tar member', 'tar-duplicate': 'Unsafe or unexpected tar member',
  'tar-extra': 'Unsafe or unexpected tar member', 'tar-missing': 'Missing tar member', 'tar-content': 'Tar member digest mismatch',
  'tar-size': 'Tar member size mismatch', 'tar-trailing': 'Invalid tar terminator or trailing data', 'tar-limit': 'Expanded tar size limit exceeded',
})) {
  test('VK candidate extract rejects ' + variant, t => {
    const f = fixture(t, variant), result = f.run();
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes(message), result.stderr);
    assert.equal(existsSync(f.output), false, 'invalid input must not create output');
    assert.equal(existsSync(join(f.dir, 'escape.js')), false);
  });
}
for (const [label, index] of [['ZIP digest', 6], ['manifest digest', 7]]) {
  test('VK candidate extract rejects wrong trusted ' + label, t => {
    const f = fixture(t); f.args[index] = 'b'.repeat(64);
    const result = f.run();
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes('digest mismatch'), result.stderr);
    assert.equal(existsSync(f.output), false);
  });
}
