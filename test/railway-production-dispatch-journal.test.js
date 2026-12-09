import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { RAILWAY_PRODUCTION } from '../scripts/railway-production-config.mjs';

const source = readFileSync(new URL('../scripts/railway-deploy-and-verify-production.mjs', import.meta.url), 'utf8');
const body = source.replace("import { writeSync, appendFileSync } from 'node:fs';\n", '')
  .replace("import { RAILWAY_PRODUCTION } from './railway-production-config.mjs';\n", '')
  .replace("import { execFileSync } from 'node:child_process';\n", '');
assert.doesNotMatch(body, /^import /m);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction('RAILWAY_PRODUCTION', 'process', 'fetch', 'console', 'writeSync', 'appendFileSync', 'setTimeout', 'AbortSignal', 'Buffer', 'execFileSync', body);
const sha = 'a'.repeat(40);

async function scenario({ failDispatch = 0, failSnapshot = 0, emptySnapshot = 0, failJournal = '', journalPath = '', failPersist = '', invalidRollback = null, rollbackSha = 'b'.repeat(40), pollOverride = null, readinessOverride = null, readinessRedirect = false, graphqlRedirect = null, verifyUrls = { telegram: 'https://telegram.invalid', vk: 'https://vk.invalid' }, domainOverrides = {}, autoDeployStatuses = {}, autoDeployErrorAt = '', autoDeployChangedAt = '', finalAutoDeployStatuses = {}, finalAutoDeployErrorAt = '', mutationResponses = {}, mainOutputs = [], mainReadErrorAt = 0, guardOverrides = {} } = {}) {
  const events = [], calls = [];
  let snapshots = 0, dispatches = 0, polls = 0, readiness = 0, statusReads = 0;
  const services = RAILWAY_PRODUCTION.services;
  const scopeName = id => id === services.telegram ? 'telegram' : id === services.vk ? 'vk' : assert.fail('foreign service');
  const type = { kind: 'SCALAR', name: 'String' };
  const ok = data => ({ ok: true, json: async () => ({ data }) });
  const fetch = async (url, options) => {
    if (url === 'https://backboard.railway.com/graphql/v2') {
      assert.equal(options.redirect, 'error');
      const { query, variables } = JSON.parse(options.body);
      const rejectRedirect = () => {
        if (graphqlRedirect.mode === 'reject') throw Error('fixture redirect rejected');
        return { ok: true, redirected: true, json: async () => assert.fail('redirected GraphQL body must not be read') };
      };
      if (graphqlRedirect?.at === 'schema' && query.includes('DeployMutationSchema')) return rejectRedirect();
      if (query.includes('DeployMutationSchema')) return ok({ __type: { fields: [{
        name: 'serviceInstanceDeployV2',
        args: ['serviceId', 'environmentId', 'commitSha'].map(name => ({ name, type })),
        type
      }] } });
      if (query.includes('ProductionServiceDomains')) {
        const name = scopeName(variables.serviceId);
        assert.equal(variables.projectId, RAILWAY_PRODUCTION.projectId);
        assert.equal(variables.environmentId, RAILWAY_PRODUCTION.environmentId);
        calls.push('domains:' + name);
        const domains = Object.hasOwn(domainOverrides, name) ? domainOverrides[name] :
          { serviceDomains: [{ domain: name + '.invalid' }], customDomains: [] };
        return ok({ domains });
      }
      if (query.includes('ProductionAutoDeployStatus')) {
        const name = scopeName(variables.serviceId);
        assert.equal(variables.projectId, RAILWAY_PRODUCTION.projectId);
        assert.equal(variables.environmentId, RAILWAY_PRODUCTION.environmentId);
        assert.match(query, /serviceInstanceAutoDeployStatus\(projectId: \$projectId, environmentId: \$environmentId, serviceId: \$serviceId\)/);
        statusReads++;
        calls.push('autodeploy:' + name);
        if (graphqlRedirect?.at === 'autodeploy:' + name) return rejectRedirect();
        if (autoDeployErrorAt === name) return { ok: true, json: async () => ({ errors: [{ message: 'Not Authorized' }], data: null }) };
        // A final-round override is only visible after both dispatches and readiness.
        if (dispatches === 2 && readiness === 2) {
          if (finalAutoDeployErrorAt === name) throw Error('fixture final status unavailable');
          if (Object.hasOwn(finalAutoDeployStatuses, name)) {
            return ok({ serviceInstanceAutoDeployStatus: finalAutoDeployStatuses[name] });
          }
        }
        const status = autoDeployChangedAt === name && statusReads > 2
          ? { enabled: true, canEnable: true }
          : Object.hasOwn(autoDeployStatuses, name) ? autoDeployStatuses[name] : { enabled: false, canEnable: true };
        return ok({ serviceInstanceAutoDeployStatus: status });
      }
      if (query.includes('CompetingDeployments')) {
        const name = scopeName(variables.input.serviceId);
        assert.equal(variables.input.projectId, RAILWAY_PRODUCTION.projectId);
        assert.equal(variables.input.environmentId, RAILWAY_PRODUCTION.environmentId);
        const scope = { serviceId: variables.input.serviceId, environmentId: variables.input.environmentId };
        calls.push('competing:' + dispatches + ':' + name);
        const nodes = [{ id: 'old-' + name, status: 'SUCCESS', ...scope }];
        if ((dispatches >= 1 && name === 'telegram') || dispatches >= 2) nodes.push({
          id: 'new-' + name, status: dispatches >= 2 ? 'SUCCESS' : 'BUILDING',
          ...scope, meta: { commitHash: sha }
        });
        const override = guardOverrides[dispatches + ':' + name];
        const rows = override ? override(nodes, scope) : nodes;
        return ok({ deployments: rows === null ? null : { edges: rows.map(node => ({ node })) } });
      }
      if (query.includes('RecentDeployments')) {
        const name = scopeName(variables.input.serviceId);
        assert.equal(variables.input.projectId, RAILWAY_PRODUCTION.projectId);
        assert.equal(variables.input.environmentId, RAILWAY_PRODUCTION.environmentId);
        if (!dispatches) {
          snapshots++;
          calls.push('snapshot:' + name);
          if (snapshots === failSnapshot) throw Error('snapshot failure');
          assert.match(query, /canRollback/);
          assert.match(query, /serviceId environmentId canRollback meta/);
          const candidate = { id: 'old-' + name, status: 'SUCCESS',
            createdAt: '2026-11-09T00:00:00Z', serviceId: variables.input.serviceId,
            environmentId: variables.input.environmentId, canRollback: true,
            meta: { commitHash: rollbackSha } };
          if (name === 'vk' && invalidRollback) Object.assign(candidate, invalidRollback);
          const nodes = snapshots === emptySnapshot ? [] : [candidate];
          return ok({ deployments: { edges: nodes.map(node => ({ node })) } });
        }
        polls++;
        const node = { id: 'new-' + name, status: 'SUCCESS',
          serviceId: variables.input.serviceId, environmentId: variables.input.environmentId,
          meta: { commitHash: sha } };
        if (name === 'vk' && pollOverride) Object.assign(node, pollOverride);
        return ok({ deployments: { edges: [{ node }] } });
      }
      if (query.includes('mutation DeployExactCommit')) {
        dispatches++;
        const name = scopeName(variables.serviceId);
        calls.push('mutation:' + name);
        assert.equal(variables.commitSha, sha);
        assert.equal(variables.environmentId, RAILWAY_PRODUCTION.environmentId);
        if (graphqlRedirect?.at === 'mutation:' + name) return rejectRedirect();
        if (dispatches === failDispatch) return { ok: false, status: 503, json: async () => ({}) };
        const value = Object.hasOwn(mutationResponses, name) ? mutationResponses[name] : 'new-' + name;
        return ok({ serviceInstanceDeployV2: value });
      }
      assert.fail('unexpected GraphQL operation');
    }
    assert.match(url, /^https:\/\/(?:telegram|vk)\.invalid\/api\/release-readiness$/);
    readiness++;
    assert.equal(options.redirect, 'error');
    const redirect = readinessRedirect && url.startsWith('https://vk.invalid/');
    if (redirect && readinessRedirect === 'reject') throw Error('fixture redirect rejected');
    return { ok: true, redirected: Boolean(redirect), json: async () => ({
      ok: true, environment: 'production', databaseFingerprint: 'fixture', legalConfigured: true,
      identityTombstoneSecretConfigured: true, releaseCommit: sha, accountMode: 'separate',
      unifiedAccounts: false, linkCodes: false, termsVersion: 'fixture', ...readinessOverride
    }) };
  };
  const write = (fd, line) => {
    assert.equal(fd, 1);
    assert.ok(line.startsWith('PIVNIK_DISPATCH_JOURNAL '));
    const record = JSON.parse(line.slice('PIVNIK_DISPATCH_JOURNAL '.length));
    if (record.event + ':' + record.service === failJournal) return 0;
    assert.equal(record.releaseCommit, sha);
    assert.equal(record.environmentId, RAILWAY_PRODUCTION.environmentId);
    assert.equal(record.projectId, RAILWAY_PRODUCTION.projectId);
    events.push(record);
    calls.push(record.event + ':' + record.service);
    return Buffer.byteLength(line);
  };
  const persist = (path, line, options) => {
    assert.equal(path, journalPath);
    assert.equal(options.flush, true);
    const record = JSON.parse(line);
    if (record.event + ':' + record.service === failPersist) throw Error('fixture disk write failure');
    appendFileSync(path, line, options);
  };
  let mainReads = 0;
  const git = (command, args, options) => {
    assert.equal(command, 'git');
    assert.deepEqual(args, ['ls-remote', '--heads', 'origin', 'refs/heads/main']);
    assert.equal(options.encoding, 'utf8');
    assert.ok(options.timeout > 0);
    mainReads++;
    calls.push('main:' + mainReads);
    if (mainReads === mainReadErrorAt) throw Error('fixture remote unavailable');
    return mainOutputs[mainReads - 1] ?? sha + '\trefs/heads/main\n';
  };
  let error;
  try {
    await run(RAILWAY_PRODUCTION, { env: {
      RAILWAY_TOKEN: 'fixture-only', RELEASE_COMMIT_SHA: sha,
      PIVNIK_DISPATCH_JOURNAL_PATH: journalPath,
      TELEGRAM_SERVICE_VERIFY_URL: verifyUrls.telegram,
      VK_SERVICE_VERIFY_URL: verifyUrls.vk
    } }, fetch, { log() {} }, write, persist, () => assert.fail('unexpected retry'), { timeout: () => ({}) }, Buffer, git);
  } catch (e) { error = e; }
  return { events, calls, dispatches, polls, readiness, mainReads, error };
}

test('first and second dispatch failures record ambiguous outcome and all known accepted IDs', async () => {
  for (const failDispatch of [1, 2]) {
    const result = await scenario({ failDispatch });
    assert.match(result.error?.message, /dispatch outcome unknown/);
    assert.equal(result.dispatches, failDispatch);
    assert.equal(result.polls, 0);
    assert.equal(result.readiness, 0);
    const last = result.events.at(-1);
    assert.equal(last.event, 'dispatch_outcome_unknown');
    assert.deepEqual(last.acceptedDeployments, failDispatch === 1 ? {} : { telegram: 'new-telegram' });
    if (failDispatch === 2) {
      assert.equal(result.events.find(e => e.event === 'dispatch_accepted').deploymentId, 'new-telegram');
      assert.ok(result.calls.indexOf('dispatch_accepted:telegram') < result.calls.indexOf('mutation:vk'));
    }
  }
});

test('both rollback candidate snapshots precede dispatch and success preserves both accepted IDs', async () => {
  const result = await scenario();
  assert.equal(result.error, undefined);
  assert.equal(result.dispatches, 2);
  assert.equal(result.polls, 2);
  assert.equal(result.readiness, 2);
  assert.deepEqual(result.events.slice(0, 2).map(x => [x.event, x.candidates[0].deploymentId]), [
    ['rollback_candidates_unverified', 'old-telegram'], ['rollback_candidates_unverified', 'old-vk']
  ]);
  for (const snapshot of result.events.slice(0, 2)) {
    assert.equal(snapshot.candidates[0].sha, 'b'.repeat(40));
    assert.equal(snapshot.candidates[0].canRollback, true);
  }
  assert.ok(result.calls.indexOf('rollback_candidates_unverified:vk') < result.calls.indexOf('mutation:telegram'));
  assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram', vk: 'new-vk' });
});

test('missing or inaccessible rollback candidates prevent every mutation', async () => {
  for (const options of [{ failSnapshot: 2 }, { emptySnapshot: 2 }]) {
    const result = await scenario(options);
    assert.ok(result.error);
    assert.equal(result.dispatches, 0);
  }
});

test('historical SUCCESS without scoped provider rollback eligibility cannot start either deploy', async () => {
  for (const invalidRollback of [
    { canRollback: false }, { canRollback: undefined }, { canRollback: 'true' },
    { serviceId: RAILWAY_PRODUCTION.services.telegram },
    { environmentId: 'foreign-environment' },
    { meta: {} }, { meta: { commitHash: 'not-a-sha' } },
    { createdAt: 'invalid' }, { status: 'REMOVED' }
  ]) {
    const result = await scenario({ invalidRollback });
    assert.match(result.error?.message, /no scoped SUCCESS candidate with provider canRollback=true/);
    assert.equal(result.dispatches, 0);
    assert.equal(result.polls, 0);
    assert.equal(result.readiness, 0);
    assert.equal(result.events.at(-1).service, 'vk');
    assert.deepEqual(result.events.at(-1).candidates, []);
  }
});

test('both services require a shared rollback SHA distinct from the release before any mutation', async () => {
  for (const rollbackSha of ['c'.repeat(40), sha]) {
    const result = await scenario({ invalidRollback: { meta: { commitHash: rollbackSha } } });
    assert.match(result.error?.message, /No common prior rollback SHA/);
    assert.equal(result.dispatches, 0);
    assert.equal(result.polls, 0);
    assert.equal(result.readiness, 0);
    assert.deepEqual(result.events.map(event => event.event), [
      'rollback_candidates_unverified', 'rollback_candidates_unverified'
    ]);
  }
  const sameRelease = await scenario({ rollbackSha: sha });
  assert.match(sameRelease.error?.message, /No common prior rollback SHA/);
  assert.equal(sameRelease.dispatches, 0);
  assert.equal(sameRelease.readiness, 0);
  const valid = await scenario({ invalidRollback: { meta: { commitHash: 'B'.repeat(40) } } });
  assert.equal(valid.error, undefined);
  assert.equal(valid.dispatches, 2);
});

test('successful deployment must attest its exact SHA and service/environment before readiness', async () => {
  for (const pollOverride of [
    { serviceId: RAILWAY_PRODUCTION.services.telegram }, { environmentId: 'foreign-environment' },
    { meta: { commitHash: 'b'.repeat(40) } }, { meta: {} }, { meta: undefined },
    { meta: { commitHash: 123 } }, { serviceId: undefined }, { environmentId: undefined }
  ]) {
    const result = await scenario({ pollOverride });
    assert.match(result.error?.message, /successful deployment identity or exact commit SHA mismatch/);
    assert.equal(result.dispatches, 2);
    assert.equal(result.polls, 2);
    assert.equal(result.readiness, 0);
    assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram', vk: 'new-vk' });
  }
  const positive = await scenario({ pollOverride: { meta: { commitHash: sha.toUpperCase() } } });
  assert.equal(positive.error, undefined);
  assert.equal(positive.readiness, 2);
});

test('readiness rejects malformed success flags and absent or invalid shared metadata', async () => {
  for (const readinessOverride of [
    { ok: 'false' }, { legalConfigured: 'false' }, { identityTombstoneSecretConfigured: 'false' },
    { databaseFingerprint: 123 }, { databaseFingerprint: ' ' },
    { termsVersion: undefined }, { termsVersion: null }, { termsVersion: ' ' }, { termsVersion: 123 }
  ]) {
    const result = await scenario({ readinessOverride });
    // The fixture refuses to sleep/retry, so a malformed readiness response
    // must fail instead of returning success; neither dispatch may be retried.
    assert.match(result.error?.message, /unexpected retry/);
    assert.equal(result.dispatches, 2);
    assert.equal(result.polls, 2);
    assert.equal(result.readiness, 2);
    assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram', vk: 'new-vk' });
  }
  const positive = await scenario();
  assert.equal(positive.error, undefined);
});

test('readiness cannot use a redirected VK response as independent service evidence', async () => {
  for (const readinessRedirect of ['reject', 'followed']) {
    const result = await scenario({ readinessRedirect });
    assert.match(result.error?.message, /unexpected retry/);
    assert.equal(result.dispatches, 2);
    assert.equal(result.polls, 2);
    assert.equal(result.readiness, 2);
    assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram', vk: 'new-vk' });
  }
  const positive = await scenario();
  assert.equal(positive.error, undefined);
});

test('readiness origins must be registered to distinct scoped Railway services before dispatch', async () => {
  const domain = value => ({ serviceDomains: [{ domain: value }], customDomains: [] });
  for (const options of [
    { verifyUrls: { telegram: 'https://telegram.invalid', vk: 'https://telegram.invalid' } },
    { verifyUrls: { telegram: 'https://vk.invalid', vk: 'https://telegram.invalid' } },
    { verifyUrls: { telegram: 'https://telegram.invalid', vk: 'https://foreign.invalid' } },
    { verifyUrls: { telegram: 'https://telegram.invalid', vk: 'http://vk.invalid' } },
    { verifyUrls: { telegram: 'https://telegram.invalid', vk: 'https://vk.invalid:8443' } },
    { verifyUrls: { telegram: 'https://telegram.invalid', vk: 'https://user@vk.invalid' } },
    { verifyUrls: { telegram: 'https://telegram.invalid', vk: 'https://vk.invalid/path' } },
    { verifyUrls: { telegram: 'https://telegram.invalid', vk: 'https://vk.invalid?x=1' } },
    { verifyUrls: { telegram: 'https://telegram.invalid', vk: 'https://vk.invalid#fragment' } },
    { domainOverrides: { vk: null } },
    { domainOverrides: { vk: { serviceDomains: [], customDomains: [] } } },
    { domainOverrides: { vk: domain('vk.invalid/path') } },
    { domainOverrides: { vk: domain('telegram.invalid') }, verifyUrls: {
      telegram: 'https://TELEGRAM.invalid:443/', vk: 'https://telegram.invalid'
    } }
  ]) {
    const result = await scenario(options);
    assert.match(result.error?.message, /invalid readiness HTTPS origin|not registered|domain inventory|no public domain|invalid public domain|origins must be distinct/);
    assert.equal(result.dispatches, 0);
    assert.equal(result.readiness, 0);
    assert.equal(result.events.length, 0);
    assert.ok(result.calls.includes('domains:telegram'));
    assert.ok(result.calls.includes('domains:vk'));
  }
  for (const options of [
    {},
    { verifyUrls: {} },
    { verifyUrls: { telegram: 'https://TELEGRAM.invalid:443/', vk: 'https://vk.invalid/' } },
    { domainOverrides: { vk: { serviceDomains: [{ domain: 'other.invalid' }], customDomains: [{ domain: 'vk.invalid' }] } } }
  ]) {
    const result = await scenario(options);
    assert.equal(result.error, undefined);
    assert.equal(result.dispatches, 2);
    assert.equal(result.readiness, 2);
    for (const name of ['telegram', 'vk']) {
      assert.ok(result.calls.indexOf('domains:' + name) < result.calls.indexOf('mutation:telegram'));
    }
  }
});

test('authenticated Railway GraphQL redirects fail closed without retry or parsing redirected data', async () => {
  for (const mode of ['reject', 'followed']) {
    const preflight = await scenario({ graphqlRedirect: { at: 'schema', mode } });
    assert.match(preflight.error?.message, /redirect/i);
    assert.equal(preflight.dispatches, 0);
    assert.equal(preflight.events.length, 0);
    assert.equal(preflight.readiness, 0);

    const dispatch = await scenario({ graphqlRedirect: { at: 'mutation:vk', mode } });
    assert.match(dispatch.error?.message, /dispatch outcome unknown/);
    assert.equal(dispatch.dispatches, 2);
    assert.equal(dispatch.polls, 0);
    assert.equal(dispatch.readiness, 0);
    assert.equal(dispatch.events.at(-1).event, 'dispatch_outcome_unknown');
    assert.deepEqual(dispatch.events.at(-1).acceptedDeployments, { telegram: 'new-telegram' });
  }
  const direct = await scenario();
  assert.equal(direct.error, undefined);
  assert.equal(direct.readiness, 2);
});

test('REL-01 requires live disabled auto-deploy status for both exact services before any dispatch', async () => {
  for (const name of ['telegram', 'vk']) {
    for (const status of [null, {}, { enabled: true, canEnable: true },
      { enabled: 'false', canEnable: true }, { enabled: false },
      { enabled: false, canEnable: false }, { enabled: false, canEnable: 'true' }]) {
      const result = await scenario({ autoDeployStatuses: { [name]: status } });
      assert.match(result.error?.message, /auto-deploy isolation not confirmed/);
      assert.equal(result.dispatches, 0);
      assert.equal(result.readiness, 0);
    }
    for (const options of [{ autoDeployErrorAt: name },
      { graphqlRedirect: { at: 'autodeploy:' + name, mode: 'reject' } },
      { graphqlRedirect: { at: 'autodeploy:' + name, mode: 'followed' } }]) {
      const result = await scenario(options);
      assert.match(result.error?.message, /auto-deploy status unavailable/);
      assert.equal(result.dispatches, 0);
      assert.equal(result.readiness, 0);
    }
  }
  const valid = await scenario();
  assert.equal(valid.error, undefined);
  assert.deepEqual(valid.calls.filter(call => call.startsWith('autodeploy:') || call.startsWith('mutation:')),
    ['autodeploy:telegram', 'autodeploy:vk', 'mutation:telegram',
      'autodeploy:telegram', 'autodeploy:vk', 'mutation:vk',
      'autodeploy:telegram', 'autodeploy:vk']);
});

test('REL-01 loss of isolation after first dispatch stops second mutation and preserves accepted ID', async () => {
  for (const name of ['telegram', 'vk']) {
    const result = await scenario({ autoDeployChangedAt: name });
    assert.match(result.error?.message, /auto-deploy isolation not confirmed/);
    assert.equal(result.dispatches, 1);
    assert.equal(result.polls, 0);
    assert.equal(result.readiness, 0);
    assert.equal(result.events.at(-1).event, 'dispatch_accepted');
    assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram' });
  }
});

test('failed journal write stops before dispatch or further mutation', async () => {
  for (const [event, count] of [['dispatch_started:telegram', 0], ['dispatch_accepted:telegram', 1], ['dispatch_started:vk', 1]]) {
    const result = await scenario({ failJournal: event });
    assert.match(result.error?.message, /Incomplete dispatch journal write/);
    assert.equal(result.dispatches, count);
  }
});


test('recovery JSONL survives second dispatch failure and contains only structured records', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pivnik-dispatch-journal-'));
  try {
    const journalPath = join(dir, 'journal.jsonl');
    const result = await scenario({ failDispatch: 2, journalPath });
    assert.match(result.error?.message, /dispatch outcome unknown/);
    const raw = readFileSync(journalPath, 'utf8');
    const records = raw.trimEnd().split('\n').map(JSON.parse);
    assert.deepEqual(records, result.events);
    assert.deepEqual(records.at(-1).acceptedDeployments, { telegram: 'new-telegram' });
    assert.equal(records.at(-1).event, 'dispatch_outcome_unknown');
    assert.doesNotMatch(raw, /fixture-only|authorization|Project-Access-Token/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('failed recovery file write prevents further mutations and preserves earlier records', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pivnik-dispatch-persist-'));
  try {
    const before = await scenario({ journalPath: join(dir, 'missing', 'journal.jsonl') });
    assert.ok(before.error);
    assert.equal(before.dispatches, 0);
    const journalPath = join(dir, 'journal.jsonl');
    const after = await scenario({ journalPath, failPersist: 'dispatch_started:vk' });
    assert.match(after.error?.message, /fixture disk write failure/);
    assert.equal(after.dispatches, 1);
    const records = readFileSync(journalPath, 'utf8').trimEnd().split('\n').map(JSON.parse);
    assert.equal(records.at(-1).event, 'dispatch_accepted');
    assert.equal(records.at(-1).deploymentId, 'new-telegram');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('workflow uploads recovery JSONL on ordinary deploy failure, never on skipped or cancelled deploy', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release-gate.yml', import.meta.url), 'utf8');
  const deploy = workflow.split('      - name: Deploy exact commit and verify both production services\n')[1].split('\n      - name: Upload production dispatch recovery journal')[0];
  assert.match(deploy, /id: production_deploy/);
  assert.match(deploy, /umask 077/);
  assert.ok(deploy.includes('(set -o noclobber; : > "$PIVNIK_DISPATCH_JOURNAL_PATH")'));
  const upload = workflow.split('      - name: Upload production dispatch recovery journal\n')[1].split('\n      - name: ')[0];
  const expression = upload.split('if: ${{ ')[1].split(' }}')[0];
  for (const outcome of ['success', 'failure', 'skipped', 'cancelled', '']) {
    for (const cancelled of [false, true]) {
      assert.equal(runInNewContext(expression, { cancelled: () => cancelled, steps: { production_deploy: { outcome } } }),
        !cancelled && ['success', 'failure'].includes(outcome));
    }
  }
  const path = '${{ runner.temp }}/pivnik-dispatch-${{ github.run_id }}-${{ github.run_attempt }}.jsonl';
  assert.ok(deploy.includes('PIVNIK_DISPATCH_JOURNAL_PATH: ' + path));
  assert.ok(upload.includes('path: ' + path));
  assert.ok(upload.includes('name: production-dispatch-journal-${{ github.run_id }}-${{ github.run_attempt }}-${{ github.sha }}'));
  assert.match(upload, /if-no-files-found: error/);
  assert.match(upload, /retention-days: 30/);
  assert.doesNotMatch(upload, /secrets\.|continue-on-error/);
});


test('malformed Railway acceptance ID is ambiguous and stops further dispatch', async () => {
  for (const [name, count] of [['telegram', 1], ['vk', 2]]) {
    for (const value of [null, '', ' ', 'new-telegram\n', { id: 123 }, { id: {} }, true, 'x'.repeat(129), 'bad/id']) {
      const result = await scenario({ mutationResponses: { [name]: value } });
      assert.match(result.error?.message, /dispatch outcome unknown/);
      assert.equal(result.dispatches, count);
      assert.equal(result.polls, 0);
      assert.equal(result.readiness, 0);
      assert.equal(result.events.at(-1).event, 'dispatch_outcome_unknown');
      assert.deepEqual(result.events.at(-1).acceptedDeployments, count === 1 ? {} : { telegram: 'new-telegram' });
      assert.equal(result.events.filter(e => e.event === 'dispatch_accepted').length, count - 1);
    }
  }
  const valid = await scenario({ mutationResponses: { telegram: { id: 'new-telegram' } } });
  assert.equal(valid.error, undefined);
  assert.equal(valid.readiness, 2);
});

test('REL-01 re-verifies current main before each mutation and preserves partial acceptance', async () => {
  const valid = sha + '\trefs/heads/main\n';
  const moved = 'c'.repeat(40) + '\trefs/heads/main\n';
  for (const [options, count] of [
    [{ mainOutputs: [moved] }, 0],
    [{ mainOutputs: [''] }, 0],
    [{ mainOutputs: [sha + '\trefs/heads/other\n'] }, 0],
    [{ mainOutputs: [valid + valid] }, 0],
    [{ mainReadErrorAt: 1 }, 0],
    [{ mainOutputs: [valid, moved] }, 1],
    [{ mainReadErrorAt: 2 }, 1]
  ]) {
    const result = await scenario(options);
    assert.match(result.error?.message, /Current origin\/main/);
    assert.equal(result.dispatches, count);
    assert.equal(result.mainReads, count + 1);
    assert.equal(result.polls, 0);
    assert.equal(result.readiness, 0);
    assert.equal(result.events.filter(e => e.event === 'dispatch_started').length, count);
    if (count === 1) {
      assert.equal(result.events.at(-1).event, 'dispatch_accepted');
      assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram' });
    }
  }
  const result = await scenario({ mainOutputs: [valid, valid] });
  assert.equal(result.error, undefined);
  assert.equal(result.mainReads, 2);
  assert.equal(result.dispatches, 2);
  assert.deepEqual(result.calls.filter(c => c.startsWith('main:') || c.startsWith('mutation:')),
    ['main:1', 'mutation:telegram', 'main:2', 'mutation:vk']);
});

test('REL-01 blocks already pending or unknown competing deployments before either mutation', async () => {
  for (const count of [0, 1]) {
    for (const name of ['telegram', 'vk']) {
      for (const status of ['QUEUED', 'BUILDING', 'DEPLOYING', 'NEEDS_APPROVAL', 'INITIALIZING', 'WAITING', 'REMOVING', 'UNKNOWN']) {
        const result = await scenario({ guardOverrides: {
          [count + ':' + name]: (nodes, scope) => [...nodes, {
            id: 'competing', status, ...scope, meta: { commitHash: sha }
          }]
        } });
        assert.match(result.error?.message, /competing or unknown deployment state/);
        assert.equal(result.dispatches, count);
        assert.equal(result.polls, 0);
        assert.equal(result.readiness, 0);
        if (count === 1) assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram' });
      }
    }
  }
  const clean = await scenario();
  assert.equal(clean.error, undefined);
  assert.equal(clean.dispatches, 2);
  assert.deepEqual(clean.calls.filter(c => c.startsWith('competing:') || c.startsWith('mutation:')),
    ['competing:0:telegram', 'competing:0:vk', 'mutation:telegram',
      'competing:1:telegram', 'competing:1:vk', 'mutation:vk',
      'competing:2:telegram', 'competing:2:vk']);
});

test('REL-01 competing deployment readback fails closed on malformed or unconfirmed records', async () => {
  for (const override of [
    () => null, () => [], () => [null],
    (nodes) => [{ ...nodes[0], serviceId: 'foreign' }],
    (nodes) => [{ ...nodes[0], environmentId: 'foreign' }],
    (nodes) => [nodes[0], nodes[0]]
  ]) {
    const result = await scenario({ guardOverrides: { '0:vk': override } });
    assert.match(result.error?.message, /competing deployment inventory/);
    assert.equal(result.dispatches, 0);
  }
  for (const override of [
    nodes => nodes.slice(0, 1),
    nodes => [nodes[0], { ...nodes[1], meta: { commitHash: 'b'.repeat(40) } }],
    nodes => [nodes[0], { ...nodes[1], status: 'FAILED' }],
    nodes => [nodes[0], { ...nodes[1], meta: null }]
  ]) {
    const result = await scenario({ guardOverrides: { '1:telegram': override } });
    assert.match(result.error?.message, /accepted deployment/);
    assert.equal(result.dispatches, 1);
    assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram' });
  }
});

test('REL-01 blocks newly observed competing terminal IDs between dispatches', async () => {
  for (const name of ['telegram', 'vk']) {
    for (const status of ['SUCCESS', 'FAILED', 'CRASHED', 'REMOVED', 'SKIPPED', 'SLEEPING']) {
      const result = await scenario({ guardOverrides: {
        ['1:' + name]: (nodes, scope) => [{
          id: 'new-foreign-terminal', status, ...scope, meta: { commitHash: 'c'.repeat(40) }
        }, ...nodes]
      } });
      assert.match(result.error?.message, /new competing deployment observed between dispatches/);
      assert.equal(result.dispatches, 1);
      assert.equal(result.polls, 0);
      assert.equal(result.readiness, 0);
      assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram' });
    }
  }
  const ownSettled = await scenario({ guardOverrides: {
    '1:telegram': nodes => nodes.map(node => node.id === 'new-telegram' ? { ...node, status: 'SUCCESS' } : node).reverse()
  } });
  assert.equal(ownSettled.error, undefined);
  assert.equal(ownSettled.dispatches, 2);
  assert.equal(ownSettled.readiness, 2);
});

test('REL-01 final inventory blocks late competing deployments and lost exact SUCCESS after readiness', async () => {
  for (const name of ['telegram', 'vk']) {
    for (const [override, message] of [
      [(nodes, scope) => [{ id: 'late-foreign', status: 'SUCCESS', ...scope }, ...nodes], /new competing deployment/],
      [(nodes, scope) => [{ id: 'late-foreign', status: 'DEPLOYING', ...scope }, ...nodes], /competing or unknown deployment/],
      [nodes => nodes.filter(node => node.id !== 'new-' + name), /accepted deployment not listed/],
      [nodes => nodes.map(node => node.id === 'new-' + name ? { ...node, status: 'BUILDING' } : node), /accepted deployment state or SHA/],
      [nodes => nodes.map(node => node.id === 'new-' + name ? { ...node, status: 'FAILED' } : node), /accepted deployment state or SHA/],
      [nodes => nodes.map(node => node.id === 'new-' + name ? { ...node, meta: { commitHash: 'b'.repeat(40) } } : node), /accepted deployment state or SHA/],
      [() => null, /competing deployment inventory missing/]
    ]) {
      const result = await scenario({ guardOverrides: { ['2:' + name]: override } });
      assert.match(result.error?.message, message);
      assert.equal(result.dispatches, 2);
      assert.equal(result.polls, 2);
      assert.equal(result.readiness, 2);
      assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram', vk: 'new-vk' });
    }
  }
  const clean = await scenario();
  assert.equal(clean.error, undefined);
  assert.equal(clean.dispatches, 2);
  assert.equal(clean.readiness, 2);
  assert.deepEqual(clean.calls.slice(-2), ['competing:2:telegram', 'competing:2:vk']);
});

test('REL-01 final isolation read rejects re-enabled or unverified sources after readiness', async () => {
  for (const name of ['telegram', 'vk']) {
    for (const status of [null, {}, { enabled: true, canEnable: true },
      { enabled: 'false', canEnable: true }, { enabled: false, canEnable: false }]) {
      const result = await scenario({ finalAutoDeployStatuses: { [name]: status } });
      assert.match(result.error?.message, /auto-deploy isolation not confirmed/);
      assert.equal(result.dispatches, 2);
      assert.equal(result.polls, 2);
      assert.equal(result.readiness, 2);
      assert.deepEqual(result.events.at(-1).acceptedDeployments, { telegram: 'new-telegram', vk: 'new-vk' });
    }
    const denied = await scenario({ finalAutoDeployErrorAt: name });
    assert.match(denied.error?.message, /auto-deploy status unavailable/);
    assert.equal(denied.dispatches, 2);
    assert.equal(denied.readiness, 2);
    assert.deepEqual(denied.events.at(-1).acceptedDeployments, { telegram: 'new-telegram', vk: 'new-vk' });
  }
  const clean = await scenario();
  assert.equal(clean.error, undefined);
  assert.equal(clean.dispatches, 2);
  assert.equal(clean.readiness, 2);
  assert.deepEqual(clean.calls.slice(-4), [
    'autodeploy:telegram', 'autodeploy:vk', 'competing:2:telegram', 'competing:2:vk'
  ]);
});
