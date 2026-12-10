import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// Exercise the actual inline Python validator, without running workflow/API/deploy code.
const workflow = readFileSync(new URL('../.github/workflows/synthetic-staging-gate.yml', import.meta.url), 'utf8');
const match = workflow.match(/^ {10}def validate\(run, job, check, target\):\n(?: {14,}[^\n]*\n)+/m);
assert.ok(match, 'missing inline synthetic staging validator');
const validator = match[0].split('\n').map(line => line.slice(10)).join('\n');
const skipMatch = workflow.match(/^ {10}SKIPPED = \(\n(?: {14,}[^\n]*\n)+ {10}\)/m);
assert.ok(skipMatch, 'missing inline production skip contract');
const skipContract = skipMatch[0].split('\n').map(line => line.slice(10)).join('\n');
const requiredMatch = workflow.match(/^ {10}REQUIRED = \(\n(?: {14,}[^\n]*\n)+ {10}\)/m);
assert.ok(requiredMatch, 'missing inline required regression contract');
const requiredContract = requiredMatch[0].split('\n').map(line => line.slice(10)).join('\n');
const harness = `
import json, sys
REPO = 'GrafTrahula666/pivnik-bonus-app'
BRANCH = 'ci/p0-release-gate-integration-20261115'
WORKFLOW = 326635394
TARGET = {'projectId': 'synthetic-only'}
head = 'a' * 40
${requiredContract}
${skipContract}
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
       'steps': [{'name': name, 'status': 'completed', 'conclusion': 'success'} for name in REQUIRED] +
                [{'name': name, 'status': 'completed', 'conclusion': 'skipped'} for name in SKIPPED]}
check = {'id': 456, 'head_sha': head, 'app': {'id': 15368}, 'check_suite': {'id': 789},
         'status': 'completed', 'conclusion': 'success'}
case = json.loads(sys.argv[1])
run['run_attempt'] = case['runAttempt']
job.update(case['job'])
if 'step' in case:
    selected = next(s for s in job['steps'] if s['name'] == case['step'])
    mode = case['mode']
    if mode == 'missing': job['steps'].remove(selected)
    elif mode == 'duplicate': job['steps'].append(dict(selected))
    elif mode == 'in_progress': selected['status'] = mode
    else: selected['conclusion'] = mode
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

for (const step of ["Build and verify exact production VK artifact","Upload immutable production VK candidate"]) {
  for (const mode of ['skipped','success','failure','missing','duplicate','in_progress']) {
    test('inline synthetic workflow production VK step '+mode+': '+step,()=>{
      const result=spawnSync('python3',['-c',harness,JSON.stringify({runAttempt:1,job:{run_attempt:1},step,mode})],{encoding:'utf8',timeout:5000});
      assert.ifError(result.error);
      assert.equal(result.status,mode==='skipped'?0:42,result.stderr||result.stdout);
      if(mode!=='skipped') assert.ok(result.stdout.includes('unexpected step: '+step),result.stdout);
    });
  }
}

for (const step of ["Validate complete runtime retirement audit evidence","Upload runtime retirement audit evidence","Verify uploaded runtime retirement artifact identity and bytes","Upload runtime retirement artifact binding evidence"]) {
  for (const mode of ['success','skipped','failure','missing','duplicate','in_progress']) {
    test('inline synthetic workflow retirement step '+mode+': '+step,()=>{
      const result=spawnSync('python3',['-c',harness,JSON.stringify({runAttempt:1,job:{run_attempt:1},step,mode})],{encoding:'utf8',timeout:5000});
      assert.ifError(result.error);
      assert.equal(result.status,mode==='success'?0:42,result.stderr||result.stdout);
      if(mode!=='success') assert.ok(result.stdout.includes('unexpected step: '+step),result.stdout);
    });
  }
}

for (const step of ['Checkout repository','Set up Node.js','Install exact dependencies','Install exact Business dependencies','Materialize release sources','Verify materialized release state']) {
  for (const mode of ['success','skipped','failure','missing','duplicate','in_progress']) {
    test('inline synthetic workflow build prerequisite '+mode+': '+step,()=>{
      const result=spawnSync('python3',['-c',harness,JSON.stringify({runAttempt:1,job:{run_attempt:1},step,mode})],{encoding:'utf8',timeout:5000});
      assert.ifError(result.error);
      assert.equal(result.status,mode==='success'?0:42,result.stderr||result.stdout);
      if(mode!=='success') assert.ok(result.stdout.includes('unexpected step: '+step),result.stdout);
    });
  }
}
