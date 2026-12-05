import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const workflow = readFileSync(new URL('../.github/workflows/release-gate.yml', import.meta.url), 'utf8');

test('REL-01: actual Railway dispatch shell checks exact origin main AND checkout HEAD', () => {
  const match = workflow.match(/^      - name: Deploy exact commit and verify both production services\n[\s\S]*?^        run: \|\n((?:^          .*\n)+)/m);
  assert.ok(match, 'missing actual production dispatch shell');
  const body = match[1].split('\n').map(line => line.slice(10)).join('\n');
  // Replace only the deploy command with a shell sentinel; never run the production script.
  const stub = 'node() { test "$#" = 1 && test "$1" = scripts/railway-deploy-and-verify-production.mjs || return 99; printf "FIXTURE_DISPATCH\\n"; }\n';
  const root = mkdtempSync(join(tmpdir(), 'pivnik-rel01-git-head-'));
  try {
    const origin = join(root, 'origin.git');
    const work = join(root, 'checkout');
    mkdirSync(work);
    const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' };
    const git = (...args) => execFileSync('git', args, { cwd: work, env, encoding: 'utf8' }).trim();
    git('init', '-q', '--bare', origin);
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'user.name', 'Release fixture');
    git('remote', 'add', 'origin', origin);
    const commit = value => {
      writeFileSync(join(work, 'fixture.txt'), value);
      git('add', 'fixture.txt');
      git('commit', '-qm', value);
      return git('rev-parse', 'HEAD');
    };
    let index = 0;
    const run = (sha, allowed, label) => {
      const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', stub + body], {
        cwd: work, env: { ...env, RELEASE_COMMIT_SHA: sha, PIVNIK_DISPATCH_JOURNAL_PATH: join(root, `journal-${++index}`) }, encoding: 'utf8', timeout: 10000,
      });
      assert.equal(result.error, undefined, label);
      assert.equal(result.signal, null, label);
      if (allowed) assert.equal(result.status, 0, label + ': ' + result.stderr);
      else assert.notEqual(result.status, 0, label + ': unexpectedly allowed');
      assert.equal((result.stdout.match(/FIXTURE_DISPATCH/g) || []).length, allowed ? 1 : 0, label);
    };
    const first = commit('first');
    git('push', '-q', 'origin', 'main');
    run(first, true, 'approved origin and checkout');
    const second = commit('second');
    run(first, false, 'approved origin but different checkout');
    git('push', '-q', 'origin', 'main');
    git('checkout', '-q', '--detach', first);
    run(first, false, 'origin advanced after approval');
    git('push', '-q', 'origin', 'HEAD:refs/heads/feature/main');
    git('checkout', '-q', '--detach', second);
    run(second, true, 'exact main unaffected by similarly named branch');
    git('remote', 'remove', 'origin');
    run(second, false, 'origin unavailable');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
