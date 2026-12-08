import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const workflow = new URL('../.github/workflows/vk-native-hosting-production.yml', import.meta.url);
const marker = '      - name: Verify Selectel before production deploy\n';
const boundary = '        shell: bash\n        run: |\n';
const source = await readFile(workflow, 'utf8');
assert.equal(source.split(marker).length, 2);
const step = source.split(marker)[1].split('\n      - name: ')[0];
assert.ok(step.startsWith(boundary));
const script = step.slice(boundary.length).split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');

// A shell function replaces curl; the production step is executed verbatim.
// Every invocation is recorded and exact arguments are checked before a fake status is returned.
const fakeCurl = `curl() {
  printf '%s\\n' "\${@: -1}" >&2
  [[ "$1" == -q ]] || return 90
  [[ "$*" == *"--proto =https"* ]] || return 91
  [[ "$*" == *"--write-out %{http_code}"* ]] || return 92
  [[ "$*" == *"--output /dev/null"* ]] || return 93
  for arg in "$@"; do
    case "$arg" in -L|--location|--location-trusted) return 94;; esac
  done
  case "\${@: -1}" in
    https://139.100.238.159.nip.io/healthz) code="$HEALTH_CODE";;
    https://139.100.238.159.nip.io/readyz) code="$READY_CODE";;
    *) return 95;;
  esac
  if [[ "$code" == transport-error ]]; then return 7; fi
  printf '%s' "$code"
}
`;

for (const [name, health, ready, accepted, expectedPaths] of [
  ['direct 200 on both endpoints', '200', '200', true, ['healthz', 'readyz']],
  ['health redirect (same or foreign origin)', '302', '200', false, ['healthz']],
  ['readiness redirect (same or foreign origin)', '200', '302', false, ['healthz', 'readyz']],
  ['health 204', '204', '200', false, ['healthz']],
  ['readiness 204', '200', '204', false, ['healthz', 'readyz']],
  ['health transport failure', 'transport-error', '200', false, ['healthz']],
  ['readiness transport failure', '200', 'transport-error', false, ['healthz', 'readyz']],
]) {
  test(`VK Selectel probe: ${name}`, () => {
    const result = spawnSync('bash', ['-c', fakeCurl + script], {
      env: { ...process.env, HEALTH_CODE: health, READY_CODE: ready },
      encoding: 'utf8', timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, accepted ? 0 : health === 'transport-error' || ready === 'transport-error' ? 7 : 1, result.stderr);
    assert.deepEqual(result.stderr.trim().split('\n'), expectedPaths.map(path => 'https://139.100.238.159.nip.io/' + path));
  });
}
