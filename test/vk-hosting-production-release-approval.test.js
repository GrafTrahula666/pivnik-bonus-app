import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const workflowUrl = new URL('../.github/workflows/vk-native-hosting-production.yml', import.meta.url);
const SHA = 'a'.repeat(40);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function readGuard() {
  const workflow = await readFile(workflowUrl, 'utf8');
  const start = workflow.indexOf('      - name: Verify the approved PIVNIK release for this SHA\n');
  assert.notEqual(start, -1, 'The production approval step must exist');
  const segment = workflow.slice(start);
  const match = segment.match(/^[ \t]*node --input-type=module <<'NODE'\r?\n([\s\S]*?)^[ \t]*NODE\s*$/m);
  assert.ok(match, 'Execute the real inline approval guard, not a copy of it');
  const code = match[1].split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');
  return { workflow, execute: new AsyncFunction('fetch', 'process', 'console', 'URLSearchParams', 'AbortSignal', code) };
}

function approvedRun(overrides = {}) {
  return {
    id: 42001, head_sha: SHA, head_branch: 'main',
    repository: { full_name: 'GrafTrahula666/pivnik-bonus-app', id: 1304466389 },
    path: '.github/workflows/release-gate.yml',
    event: 'workflow_dispatch', status: 'completed', conclusion: 'success',
    run_attempt: 3, ...overrides,
  };
}

function retirementSteps() {
  const names = ['Validate complete runtime retirement audit evidence',
    'Upload runtime retirement audit evidence',
    'Verify uploaded runtime retirement artifact identity and bytes',
    'Upload runtime retirement artifact binding evidence'];
  const ts = s => '2026-11-09T14:06:' + String(s).padStart(2, '0') + 'Z';
  return names.map((name, i) => ({ name, number: 12 + i, status: 'completed',
    conclusion: 'success', started_at: ts(i * 3 + 1), completed_at: ts(i * 3 + 3) }));
}

function zipRetirementReports(reports) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, bytes] of reports) {
    const single = storedDispatch(bytes, name);
    const end = single.length - 22;
    const centralOffset = single.readUInt32LE(end + 16);
    const local = single.subarray(0, centralOffset);
    const central = Buffer.from(single.subarray(centralOffset, end));
    central.writeUInt32LE(offset, 42);
    locals.push(local); centrals.push(central);
    offset += local.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(reports.length, 8);
  end.writeUInt16LE(reports.length, 10);
  end.writeUInt32LE(centrals.reduce((sum, entry) => sum + entry.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function retirementArtifacts({ payload = {}, archiveBytes, zipName = 'manifest.json', reportFault } = {}) {
  const artifacts = ['audit', 'binding'].map((type, i) => ({
    id: 9002 + i, name: 'runtime-retirement-' + type + '-42001-3',
    size_in_bytes: 1000, digest: 'sha256:' + 'c'.repeat(64), expired: false,
    archive_download_url: 'https://api.github.com/repos/GrafTrahula666/pivnik-bonus-app/actions/artifacts/' + (9002 + i) + '/zip',
    created_at: i ? '2026-11-09T14:06:11Z' : '2026-11-09T14:06:05Z',
    updated_at: i ? '2026-11-09T14:06:11Z' : '2026-11-09T14:06:05Z',
    workflow_run: { id: 42001, repository_id: 1304466389, head_branch: 'main', head_sha: SHA },
  }));
  const [audit, binding] = artifacts;
  const reports = ['canonical', 'materialized'].flatMap(phase => ['json', 'md'].map(ext =>
    ['runtime-retirement-' + phase + '.' + ext, Buffer.from('report ' + phase + '.' + ext)]));
  const files = reports.map(([path, bytes]) =>
    ({ path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }));
  if (reportFault === 'hash') files[0].sha256 = '0'.repeat(64);
  if (reportFault === 'size') files[0].size++;
  const actualReports = reportFault === 'missing' ? reports.slice(1)
    : reportFault === 'extra' ? [...reports, ['extra.txt', Buffer.from('extra')]]
    : reportFault === 'changed' ? reports.map(([name, bytes], i) =>
      [name, i ? bytes : Buffer.concat([Buffer.from('X'), bytes.subarray(1)])])
    : reports;
  const auditArchive = zipRetirementReports(actualReports);
  audit.size_in_bytes = auditArchive.length;
  audit.digest = 'sha256:' + createHash('sha256').update(auditArchive).digest('hex');
  Object.defineProperty(audit, 'archiveBytes', { value: auditArchive });
  const manifest = {
    schemaVersion: 1, kind: 'runtime-retirement-artifact-binding', releaseAuthorization: false,
    repository: 'GrafTrahula666/pivnik-bonus-app', repositoryId: 1304466389,
    event: 'workflow_dispatch', ref: 'refs/heads/main', checkoutSha: SHA, headSha: SHA, baseSha: null,
    runId: 42001, runAttempt: 3, artifactId: audit.id, archiveSha256: audit.digest.slice(7),
    artifactName: audit.name, archiveSize: audit.size_in_bytes,
    files,
    jobEvidence: {
      jobId: 9010, jobName: 'Syntax, tests and dependency audit', jobStartedAt: '2026-11-09T14:05:00Z',
      uploadStepNumber: 13, uploadStartedAt: '2026-11-09T14:06:04Z', uploadCompletedAt: '2026-11-09T14:06:06Z',
      artifactCreatedAt: audit.created_at, artifactUpdatedAt: audit.updated_at,
    },
    ...payload,
  };
  const archive = archiveBytes ?? storedDispatch(Buffer.from(JSON.stringify(manifest)), zipName);
  binding.size_in_bytes = archive.length;
  binding.digest = 'sha256:' + createHash('sha256').update(archive).digest('hex');
  Object.defineProperty(binding, 'archiveBytes', { value: archive });
  return artifacts;
}

function approvedJobs(overrides = {}) {
  return [{
    name: 'Syntax, tests and dependency audit', status: 'completed', conclusion: 'success',
    id: 9010, started_at: '2026-11-09T14:05:00Z', completed_at: '2026-11-09T14:45:00Z',
    head_sha: SHA, run_id: 42001, run_attempt: 3,
    steps: [
      { number: 21, name: 'Verify effective main branch rules before production release', status: 'completed', conclusion: 'success' },
      { number: 22, name: 'Verify existing production secrets without changing them', status: 'completed', conclusion: 'success' },
      { number: 23, name: 'Deploy exact commit and verify both production services', status: 'completed', conclusion: 'success' },
      { number: 24, name: 'Probe production documents and public endpoints', status: 'completed', conclusion: 'success' },
      { number: 25, name: 'Verify separate Telegram and VK production accounts', status: 'completed', conclusion: 'success' },
      { number: 26, name: 'Verify signed Telegram and VK production sessions', status: 'completed', conclusion: 'success' },
      { number: 3, name: 'Record manual dispatch inputs for release evidence', status: 'completed', conclusion: 'success' },
      { number: 4, name: 'Upload manual dispatch evidence', status: 'completed', conclusion: 'success' },
      ...retirementSteps(),
    ],
    ...overrides,
  }];
}

// Python zipfile-generated single-file DEFLATE fixture with a data descriptor.
// Its contents use the actual producer's version-1 JSON shape.
const ZIP = Buffer.from('UEsDBBQACAAIADZigl0AAAAAAAAAAAAAAAANAAAAZGlzcGF0Y2guanNvbpWMzQrCMBCE7z7Gniv1jx56ExUpSlv8A09lbbck2CYhm1ZEfHdjn0D3MLAz880LuBTU4oUsS60gngZgyWiWTtsnxLC1WJ8siq7BKIpCI3sl7+ObVh2P0RgIgHpSzjcf2t7rRj+KSrJBVwqf2U4lFcSL2WQyHb6lc9QaX58HwAI9hj/ed41qD3jlUBBWHLYo1eA3hEzH//cGbqVVLW3r2fUm32fXIk8uabIr8kO2Pq9OSZbCe/QBUEsHCB46zwu2AAAAKQEAAFBLAQIUAxQACAAIADZigl0eOs8LtgAAACkBAAANAAAAAAAAAAAAAACAAQAAAABkaXNwYXRjaC5qc29uUEsFBgAAAAABAAEAOwAAAPEAAAAAAA==', 'base64');
const digest = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

function approvedArtifact(overrides = {}) {
  return {
    id: 51001, name: `release-dispatch-42001-3-DEPLOY_PIVNIK_PRODUCTION-${SHA}`,
    expired: false, size_in_bytes: ZIP.length, digest: digest(ZIP),
    workflow_run: { id: 42001, repository_id: 1304466389, head_repository_id: 1304466389,
      head_branch: 'main', head_sha: SHA },
    ...overrides,
  };
}

async function evaluate({ run = approvedRun(), runs = run ? [run] : [], currentRuns = runs, jobs = approvedJobs(), totalJobs = jobs.length, artifacts = [approvedArtifact()], totalArtifacts = artifacts?.length, rejectCall = 0, httpStatus = 403, invalidJsonCall = 0, redirectCall = 0, zip = ZIP, signedUrl = 'https://test.blob.core.windows.net/signed', zipStatus = 302, bodyStatus = 200, retirementRecords = retirementArtifacts(), retirementTotal = retirementRecords?.length, retirementBodyFault = 0, manifestSha256 = 'c'.repeat(64) } = {}) {
  const { execute } = await readGuard();
  const calls = [];
  const logs = [];
  const downloadCalls = [];
  const retirementCalls = [];
  const fetch = async (url, options) => {
    if (String(url).endsWith('/actions/artifacts/51001/zip')) {
      downloadCalls.push({ url: String(url), headers: options?.headers, redirect: options?.redirect });
      return new Response(null, { status: zipStatus, headers: { location: signedUrl } });
    }
    if (String(url) === signedUrl) {
      downloadCalls.push({ url: String(url), headers: options?.headers, redirect: options?.redirect });
      return new Response(zip, { status: bodyStatus });
    }
    if (String(url).endsWith('/actions/runs/42001/artifacts?per_page=100')) {
      retirementCalls.push({ url: String(url), headers: options?.headers, redirect: options?.redirect });
      return new Response(JSON.stringify({ total_count: retirementTotal, artifacts: retirementRecords }), { status: 200 });
    }
    const retirementId = String(url).match(/\/actions\/artifacts\/(900[23])\/zip$/);
    if (retirementId) {
      retirementCalls.push({ url: String(url), headers: options?.headers, redirect: options?.redirect });
      return new Response(null, { status: 302, headers: { location: 'https://test.blob.core.windows.net/retirement-' + retirementId[1] } });
    }
    const signedRetirement = String(url).match(/^https:\/\/test\.blob\.core\.windows\.net\/retirement-(900[23])$/);
    if (signedRetirement) {
      retirementCalls.push({ url: String(url), headers: options?.headers, redirect: options?.redirect });
      const id = Number(signedRetirement[1]);
      const record = retirementRecords.find(item => item.id === id);
      return new Response(id === retirementBodyFault ? Buffer.from('corrupt') : record.archiveBytes, { status: 200 });
    }
    calls.push({ url: String(url), headers: options?.headers, redirect: options?.redirect });
    // Model fetch redirect:error: redirected evidence must fail before JSON parsing.
    if (calls.length === redirectCall && options?.redirect === 'error') {
      throw Error('Redirected GitHub release evidence was refused');
    }
    if (calls.length === rejectCall) return { ok: false, status: httpStatus, json: async () => ({}) };
    if (calls.length === invalidJsonCall) throw Error('Invalid JSON');
    if (calls.length === 1) return { ok: true, json: async () => ({ workflow_runs: runs }) };
    if (calls.length === 2) return { ok: true, json: async () => ({ jobs, total_count: totalJobs }) };
    if (calls.length === 3) return { ok: true, json: async () => ({ artifacts, total_count: totalArtifacts }) };
    if (calls.length === 4) return { ok: true, json: async () => ({ workflow_runs: currentRuns }) };
    throw Error('Unexpected fifth API call');
  };
  let error, context;
  const temp = await mkdtemp(join(tmpdir(), 'vk-approved-context-'));
  try {
    await execute(fetch, { cwd: () => fileURLToPath(new URL('../', import.meta.url)), env: {
      GITHUB_API_URL: 'https://api.github.com',
      GITHUB_REPOSITORY: 'GrafTrahula666/pivnik-bonus-app',
      GH_TOKEN: 'mock-token',
      RELEASE_SHA: SHA,
      VK_MANIFEST_SHA256: manifestSha256,
      RUNNER_TEMP: temp,
    } }, { log: msg => logs.push(msg) }, URLSearchParams, AbortSignal);
    context = JSON.parse(await readFile(join(temp, 'pivnik-vk-approved-context.json'), 'utf8'));
  } catch (cause) {
    error = cause;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  return { error, calls, logs, downloadCalls, retirementCalls, context };
}

test('VK production publishing is manual only and requires an exact SHA approval check', async () => {
  const { workflow } = await readGuard();
  assert.match(workflow, /^on:\s*\n  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^  workflow_run:/m);
  assert.match(workflow, /^    if: github\.ref == 'refs\/heads\/main'$/m);
  assert.match(workflow, /test "\$RELEASE_CONFIRM" = "DEPLOY_VK_PRODUCTION"/);
  assert.match(workflow, /git ls-remote --heads origin main/);
  const build = workflow.indexOf('      - name: Verify bundle boundaries');
  const approval = workflow.indexOf('      - name: Verify the approved PIVNIK release for this SHA');
  const publish = workflow.indexOf('      - name: Deploy to VK Mini Apps production Hosting');
  const prepare = workflow.indexOf('      - name: Prepare immutable approved VK candidate');
  const recheck = workflow.indexOf('      - name: Recheck approved VK candidate immediately before publication');
  assert.ok(approval >= 0 && approval < prepare && prepare < build && build < recheck && recheck < publish);
  assert.equal(workflow.slice(recheck, publish).match(/^      - name:/gm)?.length, 1);
  assert.match(workflow, /manifest_sha256:\s*\n\s*description:[^\n]+\n\s*required: true/);
  assert.doesNotMatch(workflow, /node scripts\/build-vk-hosting\.mjs/);
  const deployment = workflow.slice(publish);
  assert.ok(deployment.indexOf('node scripts/vk-production-handoff.mjs verify') >= 0);
  const cli = 'node "$RUNNER_TEMP/vk-cli-probe/node_modules/@vkontakte/vk-miniapps-deploy/bin/vk-miniapps-deploy"';
  assert.ok(deployment.includes(cli));
  assert.ok(deployment.indexOf('node scripts/vk-production-handoff.mjs verify') < deployment.indexOf(cli));
  assert.doesNotMatch(deployment, /\\b(?:npx|npm)\\s/);
  const install = workflow.indexOf('      - name: Install and audit locked VK publishing CLI');
  assert.ok(install >= 0 && install < approval);
  const setup = workflow.slice(install, approval);
  assert.match(workflow, /node-version: '24\\.22\\.3'/);
  assert.match(setup, /npm ci --ignore-scripts --no-audit --no-fund/);
  assert.match(setup, /npm audit --json --audit-level=low/);
  assert.match(setup, /vulnerabilities\\?\\.total !== 0/);
  assert.doesNotMatch(setup, /secrets\\.VK_MINI_APPS_ACCESS_TOKEN/);
  assert.match(deployment, /cmp "\\$RUNNER_TEMP\\/vk-cli-probe\\/package-lock\\.json"/);
});

test('approved common release succeeds and verifies the exact run attempt', async () => {
  const result = await evaluate();
  assert.equal(result.error, undefined);
  assert.equal(result.calls.length, 4);
  assert.equal(result.calls[3].url, result.calls[0].url);
  const lookup = new URL(result.calls[0].url);
  assert.match(lookup.pathname, /\/actions\/workflows\/release-gate\.yml\/runs$/);
  assert.equal(lookup.searchParams.get('head_sha'), SHA);
  assert.equal(lookup.searchParams.get('event'), 'workflow_dispatch');
  assert.equal(lookup.searchParams.get('branch'), 'main');
  assert.equal(lookup.searchParams.get('per_page'), '1');
  assert.match(result.calls[1].url, /\/actions\/runs\/42001\/attempts\/3\/jobs\?per_page=100$/);
  assert.match(result.logs.join('\n'), /Verified PIVNIK release run 42001/);
  assert.equal(result.context.run.id, 42001);
  assert.equal(result.context.run.run_attempt, 3);
  assert.equal(result.context.job.id, 9010);
  assert.equal(result.context.sha, SHA);
  assert.equal(result.context.manifestSha256, 'c'.repeat(64));
  assert.doesNotMatch(JSON.stringify(result.context), /mock-token/);
});

test('missing or malformed independent VK manifest digest denies before API calls', async () => {
  for (const manifestSha256 of ['', 'bad', 'A'.repeat(64), 'c'.repeat(63)]) {
    const result = await evaluate({ manifestSha256 });
    assert.match(result.error?.message || '', /manifest SHA-256 is required/);
    assert.equal(result.calls.length, 0);
    assert.equal(result.context, undefined);
  }
});

test('no approved release and a failed or cancelled common release must deny publishing', async () => {
  for (const run of [
    null, approvedRun({ status: 'in_progress' }), approvedRun({ conclusion: 'failure' }),
    approvedRun({ conclusion: 'cancelled' }), approvedRun({ event: 'push' }),
  ]) {
    const result = await evaluate({ run });
    assert.ok(result.error instanceof Error, 'invalid release must be denied');
    assert.equal(result.calls.length, 1);
  }
});

test('missing or ambiguous workflow run evidence denies VK before requesting jobs', async () => {
  for (const runs of [null, {}, [], [approvedRun(), approvedRun({ id: 42002 })]]) {
    const result = await evaluate({ runs });
    assert.ok(result.error instanceof Error, 'ambiguous or malformed release runs must deny');
    assert.equal(result.calls.length, 1);
  }
});

test('releases from a different branch or SHA cannot authorize VK production', async () => {
  for (const run of [approvedRun({ head_sha: 'b'.repeat(40) }), approvedRun({ head_branch: 'preview' })]) {
    const result = await evaluate({ run });
    assert.ok(result.error instanceof Error);
    assert.equal(result.calls.length, 1);
  }
});

test('a successful run from a foreign repository or unrelated workflow cannot authorize VK', async () => {
  for (const run of [
    approvedRun({ repository: { full_name: 'elsewhere/pivnik-bonus-app' } }),
    approvedRun({ repository: undefined }),
    approvedRun({ path: '.github/workflows/unrelated-success.yml' }),
    approvedRun({ path: undefined }),
  ]) {
    const result = await evaluate({ run });
    assert.ok(result.error instanceof Error, 'wrong workflow provenance must deny');
    assert.match(result.error.message, /requires a successful manually approved PIVNIK release/);
    assert.equal(result.calls.length, 1, 'must reject before requesting production jobs');
  }
});

test('successful common workflow with skipped or missing deploy/signed-session steps still denies VK', async () => {
  const valid = approvedJobs()[0].steps;
  for (const jobs of [
    [], approvedJobs({ conclusion: 'failure' }),
    approvedJobs({ steps: valid.filter(s => s.name.startsWith('Deploy')) }),
    approvedJobs({ steps: valid.map((s, i) => ({ ...s, conclusion: i === 0 ? 'skipped' : 'success' })) }),
    approvedJobs({ steps: valid.map((s, i) => ({ ...s, conclusion: i === 1 ? 'failure' : 'success' })) }),
  ]) {
    const result = await evaluate({ jobs });
    assert.ok(result.error instanceof Error, 'missing release evidence must deny');
    assert.equal(result.calls.length, 2);
  }
});

test('incomplete or unbounded GitHub jobs pagination must deny VK publication', async () => {
  for (const totalJobs of [null, 0, 2, 101, '1']) {
    const result = await evaluate({ totalJobs });
    assert.ok(result.error instanceof Error, 'partial jobs evidence must deny');
    assert.equal(result.calls.length, 2);
  }
  const result = await evaluate();
  assert.equal(result.error, undefined);
  assert.match(result.calls[1].url, /\/attempts\/3\/jobs\?per_page=100$/);
});

test('duplicate canonical release jobs deny VK even if one reports success', async () => {
  const valid = approvedJobs()[0];
  for (const jobs of [
    [valid, { ...valid, conclusion: 'failure' }],
    [valid, { ...valid, run_attempt: 2 }],
  ]) {
    const result = await evaluate({ jobs });
    assert.ok(result.error instanceof Error, 'ambiguous release evidence must deny');
    assert.equal(result.calls.length, 2);
  }
});

test('a release job still running cannot authorize VK even with a reported success conclusion', async () => {
  for (const status of [undefined, null, 'queued', 'in_progress']) {
    const result = await evaluate({ jobs: approvedJobs({ status }) });
    assert.ok(result.error instanceof Error, 'unfinished or unknown job status must deny');
    assert.equal(result.calls.length, 2);
  }
});

test('dispatch evidence, both preflights and all four common production checks are mandatory even if the workflow reports success', async () => {
  const valid = approvedJobs()[0].steps;
  assert.equal(valid.length, 12);
  for (const step of valid) {
    for (const steps of [
      valid.filter(item => item.name !== step.name),
      valid.map(item => item.name === step.name ? { ...item, conclusion: 'skipped' } : item),
      valid.map(item => item.name === step.name ? { ...item, conclusion: 'failure' } : item),
    ]) {
      const result = await evaluate({ jobs: approvedJobs({ steps }) });
      assert.ok(result.error instanceof Error, `must reject missing or unsuccessful: ${step.name}`);
      assert.equal(result.calls.length, 2);
    }
  }
});

test('duplicate mandatory production steps deny VK even when one succeeds', async () => {
  const valid = approvedJobs()[0].steps;
  for (const step of valid) {
    for (const duplicate of [{ ...step }, { ...step, conclusion: 'failure' }]) {
      const result = await evaluate({ jobs: approvedJobs({ steps: [...valid, duplicate] }) });
      assert.ok(result.error instanceof Error, `duplicate step must deny: ${step.name}`);
      assert.equal(result.calls.length, 2);
    }
  }
});

test('production approval denies smoke evidence recorded before deploy or with invalid step order', async () => {
  const valid = approvedJobs()[0].steps;
  const cases = [
    valid.map((step, i) => ({ ...step, number: i === 0 ? 22 : i === 1 ? 21 : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 1 ? 23 : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 1 ? 24 : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 2 ? 24 : i === 3 ? 23 : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 0 ? 24 : i === 1 ? 23 : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 1 ? 23 : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 2 ? 24 : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 3 ? 25 : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 0 ? undefined : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 1 ? '24' : step.number })),
    valid.map((step, i) => ({ ...step, number: i === 2 ? 0 : step.number })),
  ];
  for (const steps of cases) {
    const result = await evaluate({ jobs: approvedJobs({ steps }) });
    assert.ok(result.error instanceof Error, 'out-of-order, duplicate or missing step number must deny VK');
    assert.match(result.error.message, /deployed and verified this SHA in order/);
    assert.equal(result.calls.length, 2);
    assert.equal(result.logs.length, 0);
  }
  const approved = await evaluate();
  assert.equal(approved.error, undefined, 'correctly ordered release evidence must still pass');
});

test('dispatch evidence must be recorded and uploaded before the production preflights', async () => {
  const valid = approvedJobs()[0].steps;
  for (const [recordNumber, uploadNumber] of [[4, 3], [3, 3], [3, 21], [22, 23]]) {
    const steps = valid.map(step => step.name === 'Record manual dispatch inputs for release evidence'
      ? { ...step, number: recordNumber }
      : step.name === 'Upload manual dispatch evidence' ? { ...step, number: uploadNumber } : step);
    const result = await evaluate({ jobs: approvedJobs({ steps }) });
    assert.ok(result.error instanceof Error);
    assert.match(result.error.message, /deployed and verified this SHA in order/);
    assert.equal(result.calls.length, 2);
    assert.equal(result.logs.length, 0);
  }
  assert.equal((await evaluate()).error, undefined);
});

test('unfinished mandatory production steps deny VK publication despite a success conclusion', async () => {
  const valid = approvedJobs()[0].steps;
  for (const step of valid) {
    for (const status of [undefined, null, 'queued', 'in_progress']) {
      const steps = valid.map(item => item.name === step.name ? { ...item, status } : item);
      const result = await evaluate({ jobs: approvedJobs({ steps }) });
      assert.ok(result.error instanceof Error, `unfinished mandatory step must deny: ${step.name} (${status})`);
      assert.equal(result.calls.length, 2);
    }
  }
});

test('GitHub API denial and invalid response fail closed at every lookup stage', async () => {
  for (const arg of [
    { rejectCall: 1, httpStatus: 401 }, { rejectCall: 2, httpStatus: 503 },
    { invalidJsonCall: 1 }, { invalidJsonCall: 2 },
    { rejectCall: 3, httpStatus: 503 }, { invalidJsonCall: 3 },
    { rejectCall: 4, httpStatus: 503 }, { invalidJsonCall: 4 },
  ]) {
    const result = await evaluate(arg);
    assert.ok(result.error instanceof Error);
    assert.equal(result.logs.length, 0);
  }
});


test('redirected GitHub API evidence fails closed at every approval lookup', async () => {
  for (const redirectCall of [1, 2, 3, 4]) {
    const result = await evaluate({ redirectCall });
    assert.ok(result.error instanceof Error, 'redirect must deny VK publication');
    assert.match(result.error.message, /Redirected GitHub release evidence was refused/);
    assert.equal(result.calls.length, redirectCall);
    assert.equal(result.logs.length, 0);
    assert.ok(result.calls.every(call => call.redirect === 'error'));
  }
  const valid = await evaluate();
  assert.equal(valid.error, undefined);
  assert.deepEqual(valid.calls.map(call => call.redirect), ['error', 'error', 'error', 'error']);
});

test('release run must expose a valid positive attempt number', async () => {
  for (const attempt of [undefined, null, 0, -1, 1.5, '3']) {
    const result = await evaluate({ run: approvedRun({ run_attempt: attempt }) });
    assert.ok(result.error instanceof Error, 'invalid attempt must deny');
    assert.equal(result.calls.length, 1);
  }
});

test('production job evidence must belong to the exact release run, attempt and SHA', async () => {
  for (const override of [
    { head_sha: 'b'.repeat(40) }, { head_sha: undefined },
    { run_id: 42002 }, { run_id: undefined },
    { run_attempt: 2 }, { run_attempt: undefined },
  ]) {
    const result = await evaluate({ jobs: approvedJobs(override) });
    assert.ok(result.error instanceof Error, 'foreign job evidence must deny');
    assert.equal(result.calls.length, 2);
  }
});

test('release evidence without a positive integer workflow run ID must deny publishing', async () => {
  for (const id of [undefined, null, 0, -1, 1.5, '42001']) {
    const result = await evaluate({ run: approvedRun({ id }) });
    assert.ok(result.error instanceof Error, 'invalid run ID must deny');
    assert.equal(result.calls.length, 1, 'must reject before requesting jobs');
  }
});


test('common production release gate cannot execute deploy or smoke without exact manual confirmation', async () => {
  const gate = await readFile(new URL('../.github/workflows/release-gate.yml', import.meta.url), 'utf8');
  assert.match(gate, /workflow_dispatch:\s*\n\s*inputs:/);
  assert.match(gate, /release_confirm:\s*\n[\s\S]*?default: CANCEL/);
  for (const name of [
    'Deploy exact commit and verify both production services',
    'Probe production documents and public endpoints',
    'Verify separate Telegram and VK production accounts',
    'Verify signed Telegram and VK production sessions',
  ]) {
    const start = gate.indexOf('      - name: ' + name + '\n');
    assert.notEqual(start, -1, 'Missing production gate step: ' + name);
    const next = gate.indexOf('\n      - name: ', start + 1);
    const step = gate.slice(start, next < 0 ? undefined : next);
    const condition = step.match(/\n        if: >-\n([\s\S]*?)\n        (?:env:|run:|shell:)/);
    assert.ok(condition, 'Missing explicit conditional for ' + name);
    assert.match(condition[1], /github\.event_name == 'workflow_dispatch'/);
    assert.match(condition[1], /github\.ref == 'refs\/heads\/main'/);
    assert.match(condition[1], /inputs\.release_sha == github\.sha/);
    assert.match(condition[1], /inputs\.release_confirm == 'DEPLOY_PIVNIK_PRODUCTION'/);
    assert.doesNotMatch(step, /\n\s*continue-on-error:\s*true\b/, 'Production evidence must not be allowed to fail: ' + name);
    assert.doesNotMatch(condition[1], /\|\|/, 'Production gate must require all approval conditions: ' + name);
  }
});

test('a superseded or rerun approval cannot publish using an earlier successful job attempt', async () => {
  for (const currentRuns of [
    [], null, [approvedRun({ id: 42002 })],
    [approvedRun({ run_attempt: 4 })],
    [approvedRun({ status: 'in_progress' })],
    [approvedRun({ conclusion: 'failure' })],
    [approvedRun({ head_sha: 'b'.repeat(40) })],
    [approvedRun({ path: '.github/workflows/unrelated.yml' })],
  ]) {
    const result = await evaluate({ currentRuns });
    assert.ok(result.error instanceof Error, 'changed or unavailable latest dispatch must deny');
    assert.equal(result.calls.length, 4);
    assert.equal(result.calls[3].url, result.calls[0].url);
    assert.equal(result.logs.length, 0);
  }
  const stable = await evaluate();
  assert.equal(stable.error, undefined);
  assert.equal(stable.calls.length, 4);
});

// A shared workflow-level lock covers the entire release, including the final
// approval read and publication. A per-workflow lock leaves a cross-run race.
test('VK production and the common release gate share a non-cancelling per-ref queue', async () => {
  const vk = await readFile(workflowUrl, 'utf8');
  const common = await readFile(new URL('../.github/workflows/release-gate.yml', import.meta.url), 'utf8');
  function concurrencyBlock(source) {
    const matches = [...source.matchAll(/^concurrency:\r?\n((?:[ \t]+[^\r\n]*\r?\n)+)/gm)];
    assert.equal(matches.length, 1, 'require one workflow-level concurrency block');
    const lines = matches[0][1].split(/\r?\n/);
    function value(key) {
      const entries = lines.filter(line => line.startsWith('  ' + key + ':'));
      assert.equal(entries.length, 1, key + ' must be explicit and unique');
      return entries[0].slice(key.length + 3).trim();
    }
    return { group: value('group'), queue: value('queue'), cancel: value('cancel-in-progress') };
  }
  const a = concurrencyBlock(common);
  const b = concurrencyBlock(vk);
  assert.equal(a.group, 'release-gate-$' + '{{ github.ref }}');
  assert.deepEqual(b, a, 'production workflows must share the same queue');
  assert.equal(a.queue, 'max');
  assert.equal(a.cancel, 'false');
});

test('manual release artifact metadata must uniquely bind the approved run, attempt and SHA', async () => {
  const valid = approvedArtifact();
  const cases = [
    { artifacts: [] }, { artifacts: null }, { artifacts: [valid, valid] },
    { totalArtifacts: 2 }, { totalArtifacts: '1' },
    ...[
      { name: valid.name.replace('-3-', '-2-') },
      { name: valid.name.replace('DEPLOY_PIVNIK_PRODUCTION', 'CANCEL') },
      { name: valid.name.replace(SHA, 'b'.repeat(40)) },
      { expired: true }, { expired: undefined }, { digest: undefined },
      { digest: 'sha256:bad' }, { id: 0 }, { size_in_bytes: 0 },
      { size_in_bytes: 65537 }, { workflow_run: undefined },
      ...[
        { id: 42002 }, { repository_id: 7 }, { head_repository_id: 7 },
        { head_branch: 'preview' }, { head_sha: 'b'.repeat(40) },
      ].map(fields => ({ workflow_run: { ...valid.workflow_run, ...fields } })),
    ].map(fields => ({ artifacts: [approvedArtifact(fields)] })),
  ];
  for (const arg of cases) {
    const result = await evaluate(arg);
    assert.ok(result.error instanceof Error, 'invalid artifact metadata must deny VK');
    assert.match(result.error.message, /manual release dispatch artifact/i);
    assert.equal(result.calls.length, 3);
    assert.equal(result.logs.length, 0);
  }
  const result = await evaluate();
  assert.equal(result.error, undefined);
  const lookup = new URL(result.calls[2].url);
  assert.match(lookup.pathname, /\/actions\/runs\/42001\/artifacts$/);
  assert.equal(lookup.searchParams.get('name'), valid.name);
  assert.equal(lookup.searchParams.get('per_page'), '100');
  assert.equal(result.calls[3].url, result.calls[0].url);
});

test('VK approval verifies downloaded artifact bytes and does not forward the GitHub token', async () => {
  const good = await evaluate();
  assert.equal(good.error, undefined);
  assert.equal(good.downloadCalls.length, 2);
  assert.match(good.downloadCalls[0].url, /\/actions\/artifacts\/51001\/zip$/);
  assert.equal(good.downloadCalls[0].headers.authorization, 'Bearer mock-token');
  assert.equal(good.downloadCalls[0].redirect, 'manual');
  assert.equal(good.downloadCalls[1].headers, undefined);
  assert.equal(good.downloadCalls[1].redirect, 'error');
  const corrupt = Buffer.from(ZIP);
  corrupt[60] ^= 1;
  for (const arg of [
    { zipStatus: 200 }, { bodyStatus: 403 },
    { signedUrl: 'http://test.blob.core.windows.net/signed' },
    { signedUrl: 'https://evil.example/signed' },
    { signedUrl: 'https://test.blob.core.windows.net.evil.example/signed' },
    { signedUrl: 'https://name:password@test.blob.core.windows.net/signed' },
    { zip: corrupt }, { zip: ZIP.subarray(0, -1) },
    { zip: Buffer.concat([ZIP, Buffer.from([0])]) },
    { zip: corrupt, artifacts: [approvedArtifact({ digest: digest(corrupt) })] },
    { artifacts: [approvedArtifact({ digest: 'sha256:' + 'b'.repeat(64) })] },
  ]) {
    const result = await evaluate(arg);
    assert.ok(result.error instanceof Error);
    assert.equal(result.calls.length, 3, 'must stop before final approval reread');
    assert.equal(result.logs.length, 0);
  }
});

// Independent stored ZIP fixture constructor, no extraction or filesystem writes.
function storedDispatch(payload, filename = 'dispatch.json') {
  const bytes = Buffer.from(payload), name = Buffer.from(filename);
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i=0; i<8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  crc = (~crc) >>> 0;
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(bytes.length, 18);
  local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(bytes.length, 20); central.writeUInt32LE(bytes.length, 24);
  central.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + bytes.length, 16);
  return Buffer.concat([local, name, bytes, central, name, end]);
}

test('even a correctly hashed archive must contain exact dispatch JSON for the approved attempt', async () => {
  const payload = JSON.stringify({ schemaVersion: 1, repository: 'GrafTrahula666/pivnik-bonus-app',
    event: 'workflow_dispatch', runId: 42001, runAttempt: 3, sha: SHA,
    ref: 'refs/heads/main', releaseSha: SHA, releaseConfirm: 'DEPLOY_PIVNIK_PRODUCTION',
  }) + '\n';
  const valid = storedDispatch(payload);
  const args = zip => ({ zip, artifacts: [approvedArtifact({ digest: digest(zip), size_in_bytes: zip.length })] });
  assert.equal((await evaluate(args(valid))).error, undefined);
  for (const zip of [
    storedDispatch(payload.replace('"runId":42001', '"runId":42002')),
    storedDispatch(payload.replace('"runAttempt":3', '"runAttempt":2')),
    storedDispatch(payload.replace('"runAttempt":3', '"runAttempt":"3"')),
    storedDispatch(payload.replace(SHA, 'b'.repeat(40))),
    storedDispatch(payload.replace('DEPLOY_PIVNIK_PRODUCTION', 'CANCEL')),
    storedDispatch(payload.replace('refs/heads/main', 'refs/heads/preview')),
    storedDispatch(payload.replace('GrafTrahula666', 'foreign')),
    storedDispatch(payload.replace('"runAttempt":3', '"runAttempt":2,"runAttempt":3')),
    storedDispatch(payload.replace('"schemaVersion":1', '"schemaVersion":2')),
    storedDispatch(payload, '../dispatch.json'),
    storedDispatch('x'.repeat(4097)),
  ]) {
    const result = await evaluate(args(zip));
    assert.ok(result.error instanceof Error, 'wrong content with valid digest must deny');
    assert.equal(result.calls.length, 3);
    assert.equal(result.logs.length, 0);
  }
});

test('VK requires the same four retirement evidence stages as the final release validator, before production preflight', async () => {
  const { workflow } = await readGuard();
  const common = await readFile(new URL('../.github/workflows/release-gate.yml', import.meta.url), 'utf8');
  const metadata = await readFile(new URL('../scripts/verify-retirement-binding-metadata.mjs', import.meta.url), 'utf8');
  const block = metadata.match(/const STAGES = \[([\s\S]*?)\];/);
  assert.ok(block, 'the canonical retirement evidence stage contract must exist');
  const names = [...block[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.equal(names.length, 4);
  const required = workflow.match(/const requiredSteps = \[([\s\S]*?)\];/);
  assert.ok(required);
  const actual = [...required[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(actual.filter(name => names.includes(name)), names);
  const commonOrder = [...common.matchAll(/^      - name: (.+)$/gm)].map(match => match[1]);
  const indices = actual.map(name => commonOrder.indexOf(name));
  assert.ok(indices.every((index, i) => index >= 0 && (i === 0 || index > indices[i - 1])));
  const valid = approvedJobs()[0].steps;
  const rules = valid.find(step => step.name === 'Verify effective main branch rules before production release');
  for (const name of names) {
    for (const number of ['12', 0, rules.number + 1]) {
      const steps = valid.map(step => step.name === name ? { ...step, number } : step);
      const result = await evaluate({ jobs: approvedJobs({ steps }) });
      assert.match(result.error?.message || '', /deployed and verified this SHA in order/);
      assert.equal(result.calls.length, 2);
      assert.equal(result.downloadCalls.length, 0);
      assert.equal(result.logs.length, 0);
    }
  }
  assert.equal((await evaluate()).error, undefined);
});

test('VK independently authenticates both retirement archives before the final approval reread', async () => {
  const valid = await evaluate();
  assert.equal(valid.error, undefined);
  assert.equal(valid.retirementCalls.length, 5);
  assert.match(valid.retirementCalls[0].url, /\/actions\/runs\/42001\/artifacts\?per_page=100$/);
  for (const index of [1, 3]) {
    assert.equal(valid.retirementCalls[index].headers.authorization, 'Bearer mock-token');
    assert.equal(valid.retirementCalls[index].redirect, 'manual');
    assert.equal(valid.retirementCalls[index + 1].headers, undefined);
    assert.equal(valid.retirementCalls[index + 1].redirect, 'error');
  }
  for (const arg of [
    { retirementRecords: [] },
    { retirementTotal: 101 },
    { retirementTotal: 3 },
    { retirementRecords: retirementArtifacts().slice(0, 1) },
    { retirementRecords: [...retirementArtifacts(), retirementArtifacts()[0]] },
    { retirementRecords: retirementArtifacts({ payload: { runAttempt: 2 } }) },
    { retirementRecords: retirementArtifacts({ payload: { releaseAuthorization: true } }) },
    { retirementRecords: retirementArtifacts({ zipName: 'wrong.json' }) },
    ...['hash', 'size', 'missing', 'extra', 'changed'].map(reportFault =>
      ({ retirementRecords: retirementArtifacts({ reportFault }) })),
    { retirementBodyFault: 9002 },
    { retirementBodyFault: 9003 },
  ]) {
    const result = await evaluate(arg);
    assert.ok(result.error instanceof Error, JSON.stringify(Object.keys(arg)));
    assert.equal(result.calls.length, 3, 'must stop before final approval reread');
    assert.equal(result.logs.length, 0);
  }
});
