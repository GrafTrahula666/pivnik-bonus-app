import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// Exercise the actual inline Python validator, without running workflow/API/deploy code.
const workflow = readFileSync(new URL('../.github/workflows/synthetic-staging-gate.yml', import.meta.url), 'utf8');
const match = workflow.match(/^ {10}def validate\(run, job, check, target\):\n(?: {14,}[^\n]*\n)+/m);
assert.ok(match, 'missing inline synthetic staging validator');
const validator = match[0].split('\n').map(line => line.slice(10)).join('\n');
const harness = `
import json, sys
REPO = 'GrafTrahula666/pivnik-bonus-app'
BRANCH = 'ci/p0-release-gate-integration-20261115'
WORKFLOW = 326635394
TARGET = {'projectId': 'synthetic-only'}
head = 'a' * 40
REQUIRED = ('Run automated tests',)
SKIPPED = ('Deploy exact commit and verify both production services',)
def require(condition, reason):
    if not condition:
        raise ValueError(reason)
${validator}
run = {'id': 123, 'workflow_id': WORKFLOW, 'path': '.github/workflows/release-gate.yml',
       'event': 'pull_request', 'head_sha': head, 'head_branch': BRANCH,
       'repository': {'full_name': REPO}, 'head_repository': {'full_name': REPO},
       'pull_requests': [{'number': 496}], 'status': 'completed', 'conclusion': 'success',
       'run_attempt': 1, 'check_suite_id': 789}
job = {'id': 456, 'run_id': 123, 'head_sha': head, 'name': 'Syntax, tests and dependency audit',
       'status': 'completed', 'conclusion': 'success',
       'check_run_url': 'https://api.github.com/repos/' + REPO + '/check-runs/456',
       'steps': [{'name': REQUIRED[0], 'status': 'completed', 'conclusion': 'success'},
                 {'name': SKIPPED[0], 'status': 'completed', 'conclusion': 'skipped'}]}
check = {'id': 456, 'head_sha': head, 'app': {'id': 15368}, 'check_suite': {'id': 789},
         'status': 'completed', 'conclusion': 'success'}
case = json.loads(sys.argv[1])
run['run_attempt'] = case['runAttempt']
job.update(case['job'])
try:
    validate(run, job, check, TARGET)
except ValueError as exc:
    print(str(exc))
    sys.exit(42)
`;

for (const [label, runAttempt, job, accepted] of [
  ['first exact attempt', 1, { run_attempt: 1 }, true],
  ['rerun exact attempt', 2, { run_attempt: 2 }, true],
  ['stale job from attempt one', 2, { run_attempt: 1 }, false],
  ['future job from attempt two', 1, { run_attempt: 2 }, false],
  ['missing attempt', 1, {}, false],
  ['null attempt', 1, { run_attempt: null }, false],
  ['boolean attempt', 1, { run_attempt: true }, false],
  ['string attempt', 1, { run_attempt: '1' }, false],
  ['zero attempt', 1, { run_attempt: 0 }, false],
  ['negative attempt', 1, { run_attempt: -1 }, false],
]) {
  test('synthetic staging workflow binds job attempt: ' + label, () => {
    const result = spawnSync('python3', ['-c', harness, JSON.stringify({ runAttempt, job })], {
      encoding: 'utf8', timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, accepted ? 0 : 42, result.stderr || result.stdout);
    if (!accepted) assert.match(result.stdout, /required job not successful/);
  });
}
