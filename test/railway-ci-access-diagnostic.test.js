import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnoseRailwayCiAccess } from '../scripts/railway-ci-access-diagnostic.mjs';

const production = {
  projectId: 'expected-project',
  environmentId: 'expected-environment',
  services: { telegram: 'telegram-service', vk: 'vk-service' }
};
const secret = 'not-a-real-token-sensitive-fixture';
const result = (payload, status = 200) => new Response(JSON.stringify(payload), { status });
const authorized = () => result({ data: { variables: { SESSION_SECRET: 'private-value-not-for-logs' } } });
const denied = () => result({ errors: [{ message: 'Not Authorized', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] });

function recorder(responses) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, ...options });
    if (!responses.length) throw new Error('Unexpected request');
    return responses.shift();
  };
  return { fetchImpl, requests };
}

test('reads both authorized production services; never returns secret values', async () => {
  const { fetchImpl, requests } = recorder([authorized(), authorized()]);
  const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
  assert.deepEqual(output, { status: 'variable_read_authorized', checkedServices: ['telegram', 'vk'], mutations: 0 });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers.Authorization, `Bearer ${secret}`);
  assert.equal(requests[1].headers.Authorization, `Bearer ${secret}`);
  assert.deepEqual(requests.map(x => JSON.parse(x.body).variables.serviceId), ['telegram-service', 'vk-service']);
  assert.ok(requests.every(x => x.method === 'POST' && !/mutation/i.test(JSON.parse(x.body).query)));
  assert.ok(!JSON.stringify(output).includes(secret));
  assert.ok(!JSON.stringify(output).includes('private-value-not-for-logs'));
});

test('verifies actual reads on both services with a correctly scoped project token', async () => {
  const { fetchImpl, requests } = recorder([
    denied(),
    result({ data: { projectToken: { projectId: 'expected-project', environmentId: 'expected-environment' } } }),
    authorized(), authorized()
  ]);
  const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
  assert.deepEqual(output, { status: 'variable_read_authorized', checkedServices: ['telegram', 'vk'], mutations: 0 });
  assert.equal(requests.length, 4);
  assert.deepEqual(requests.slice(2).map(x => JSON.parse(x.body).variables.serviceId), ['telegram-service', 'vk-service']);
  assert.ok(requests.slice(1).every(x => x.headers['Project-Access-Token'] === secret));
  assert.ok(requests.every(x => x.redirect === 'error' && !/mutation/i.test(JSON.parse(x.body).query)));
  assert.equal(requests[1].headers['Project-Access-Token'], secret);
  assert.ok(!('Authorization' in requests[1].headers));
});

test('rejects a valid project token for another environment without outputting identifiers', async () => {
  const { fetchImpl } = recorder([
    denied(),
    result({ data: { projectToken: { projectId: 'expected-project', environmentId: 'foreign' } } })
  ]);
  const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
  assert.equal(output.status, 'project_token_wrong_scope');
  assert.ok(!JSON.stringify(output).includes('foreign'));
});

test('leaves revoked, wrong-workspace or insufficient-scope account tokens unresolved', async () => {
  const { fetchImpl } = recorder([denied(), denied()]);
  const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
  assert.deepEqual(output, { status: 'bearer_access_unresolved', stage: 'telegram', mutations: 0 });
});

test('rejects HTTP failures and malformed responses without reflecting server-supplied messages', async () => {
  const { fetchImpl } = recorder([result({ errors: [{ message: secret }] }, 403), denied()]);
  const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
  assert.equal(output.status, 'bearer_access_unresolved');
  assert.ok(!JSON.stringify(output).includes(secret));
});

test('does not probe another auth header after rate limit or transport error', async () => {
  for (const response of [result({}, 429), { status: 500, ok: false, json: async () => { throw new Error('bad json'); } }]) {
    const { fetchImpl, requests } = recorder([response]);
    const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
    assert.equal(output.status, 'transport_unavailable');
    assert.equal(requests.length, 1);
  }
});

test('treats Railway HTTP 5xx as an outage without probing alternate credentials', async () => {
  for (const code of [500, 502, 503]) {
    const { fetchImpl, requests } = recorder([
      result({ errors: [{ message: 'Not Authorized' }] }, code)
    ]);
    const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
    assert.deepEqual(output, { status: 'transport_unavailable', stage: 'telegram', mutations: 0 });
    assert.equal(requests.length, 1, 'server errors must not trigger a second authentication attempt');
    assert.equal(requests[0].headers.Authorization, `Bearer ${secret}`);
  }
});

test('does not confuse GraphQL schema, HTTP 400 or malformed success with token denial', async () => {
  const failures = [
    result({ errors: [{ message: 'Cannot query field variables on Query' }] }),
    result({ errors: [{ message: secret }] }, 400),
    result({ data: { variables: null } }),
    result({ data: { variables: 'unexpected' } }),
    result({ data: null }),
    result({})
  ];
  for (const failure of failures) {
    const { fetchImpl, requests } = recorder([failure]);
    const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
    assert.deepEqual(output, { status: 'api_response_unexpected', stage: 'telegram', mutations: 0 });
    assert.equal(requests.length, 1, 'only authorization denials permit fallback');
    assert.ok(!JSON.stringify(output).includes(secret));
    assert.ok(!JSON.stringify(output).includes('expected-project'));
  }
});

test('does not mislabel fallback 429/5xx or invalid JSON as an authorization denial', async () => {
  const responses = [
    result({}, 429),
    result({ errors: [{ message: 'Not Authorized' }] }, 500),
    result({}, 502),
    result({}, 503),
    { ok: true, status: 200, json: async () => { throw new Error(secret); } }
  ];
  for (const fallback of responses) {
    const { fetchImpl, requests } = recorder([denied(), fallback]);
    const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
    assert.deepEqual(output, { status: 'transport_unavailable', stage: 'telegram', mutations: 0 });
    assert.equal(requests.length, 2, 'only one bounded fallback probe is allowed');
    assert.ok(!JSON.stringify(output).includes(secret));
    assert.ok(!JSON.stringify(output).includes('expected-project'));
  }
});

test('does not call a broken project-token metadata contract a Bearer-scope failure', async () => {
  const brokenMetadata = [
    result({ errors: [{ message: 'Cannot query field projectToken on Query' }] }),
    result({ errors: [{ message: secret }] }, 400),
    result({ data: { projectToken: null } }),
    result({ data: { projectToken: { projectId: 'expected-project' } } }),
    result({})
  ];
  for (const fallback of brokenMetadata) {
    const { fetchImpl, requests } = recorder([denied(), fallback]);
    const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
    assert.deepEqual(output, { status: 'api_response_unexpected', stage: 'telegram', mutations: 0 });
    assert.equal(requests.length, 2, 'only one metadata probe is permitted');
    assert.equal(requests[1].headers['Project-Access-Token'], secret);
    assert.ok(!JSON.stringify(output).includes(secret));
    assert.ok(!JSON.stringify(output).includes('expected-project'));
  }
});

test('does not send a request when secret is missing', async () => {
  const { fetchImpl, requests } = recorder([]);
  const output = await diagnoseRailwayCiAccess({ token: '', fetchImpl, production });
  assert.deepEqual(output, { status: 'missing_ci_token', mutations: 0 });
  assert.equal(requests.length, 0);
});

test('detects second-service denial after first successful check', async () => {
  const { fetchImpl, requests } = recorder([authorized(), denied(), denied()]);
  const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
  assert.equal(output.status, 'bearer_access_unresolved');
  assert.equal(output.stage, 'vk');
  assert.equal(requests.length, 3);
});


test('operator diagnosis is manual, main-only and read-only before discovery', async () => {
  const { readFile } = await import('node:fs/promises');
  const workflow = await readFile(new URL('../.github/workflows/railway-operator.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /permissions:\s+contents: read/);
  assert.match(workflow, /default: diagnose/);
  assert.match(workflow, /options:\s+- diagnose\s+- discover/);
  assert.match(workflow, /- name: Diagnose CI Railway token scope without printing secrets\s+if: inputs\.mode == 'diagnose'/);
  assert.match(workflow, /- name: Discover Pivnik Railway services \(prints resource metadata\)\s+if: inputs\.mode == 'discover'/);
  assert.match(workflow, /run: node scripts\/railway-ci-access-diagnostic\.mjs --check/);
  assert.match(workflow, /run: node scripts\/railway-discover\.mjs/);
  assert.doesNotMatch(workflow, /railway-deploy-and-verify-production|variableCollectionUpsert/);
});

test('project token scope is insufficient without both successful variable reads', async () => {
  const scope = () => result({ data: { projectToken: { projectId: 'expected-project', environmentId: 'expected-environment' } } });
  for (const [responses, stage, count] of [
    [[denied(), scope(), denied()], 'telegram', 3],
    [[denied(), scope(), authorized(), denied()], 'vk', 4]
  ]) {
    const {fetchImpl, requests} = recorder(responses);
    assert.deepEqual(await diagnoseRailwayCiAccess({token: secret, fetchImpl, production}),
      {status: 'project_token_read_denied', stage, mutations: 0});
    assert.equal(requests.length, count);
  }
});

test('rejects malformed GraphQL error envelopes even with plausible variable data', async () => {
  for (const errors of [null, {}, 'bad', [{message: 'Not Authorized'}, {message: 'private'}]]) {
    const {fetchImpl, requests} = recorder([result({data: {variables: {}}, errors})]);
    const output = await diagnoseRailwayCiAccess({token: secret, fetchImpl, production});
    assert.equal(output.status, 'api_response_unexpected');
    assert.equal(requests.length, 1);
  }
});

test('operator diagnostic uses only dedicated read credential; legacy token never substitutes', async () => {
  const {readFile} = await import('node:fs/promises');
  const {spawnSync} = await import('node:child_process');
  const {fileURLToPath} = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/railway-ci-access-diagnostic.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [script, '--check'], {
    env: {...process.env, RAILWAY_PRODUCTION_READ_TOKEN: '', RAILWAY_API_TOKEN: secret},
    encoding: 'utf8', timeout: 5000
  });
  assert.equal(child.status, 2);
  assert.deepEqual(JSON.parse(child.stdout), {status:'missing_ci_token', mutations:0});
  assert.equal(child.stderr, '');
  const workflow = await readFile(new URL('../.github/workflows/railway-operator.yml', import.meta.url), 'utf8');
  const diagnose = workflow.split('- name: Diagnose CI Railway token scope without printing secrets')[1].split('- name: Discover')[0];
  assert.match(diagnose, /RAILWAY_PRODUCTION_READ_TOKEN: \$\{\{ secrets\.RAILWAY_OPERATOR_READ_TOKEN \}\}/);
  assert.doesNotMatch(diagnose, /RAILWAY_API_TOKEN|RAILWAY_TOKEN/);
});

test('operator modes execute only the two dependency-free Node entrypoints', async () => {
  const {readFile} = await import('node:fs/promises');
  const workflow = await readFile(new URL('../.github/workflows/railway-operator.yml', import.meta.url), 'utf8');
  const actions = [...workflow.matchAll(/^\s+uses:\s*(\S+)\s*$/gm)].map(match => match[1]);
  assert.deepEqual(actions, ['actions/checkout@v4', 'actions/setup-node@v4', 'actions/checkout@v4', 'actions/setup-node@v4']);
  const commands = [...workflow.matchAll(/^\s+run:\s*([^\r\n]+)$/gm)].map(match => match[1].trim());
  assert.deepEqual(commands, [
    'exit 1',
    'node scripts/railway-ci-access-diagnostic.mjs --check',
    'node scripts/railway-discover.mjs'
  ]);
  assert.doesNotMatch(workflow, /^\s+cache(?:-dependency-path)?:/m);
});

test('live operator credential is confined to the protected-main diagnostic job', async () => {
  const {readFile} = await import('node:fs/promises');
  const workflow = await readFile(new URL('../.github/workflows/railway-operator.yml', import.meta.url), 'utf8');
  const [reject, diagnose, discover] = ['reject-untrusted-diagnose', 'diagnose', 'discover'].map(name =>
    workflow.split(new RegExp('^  ' + name + ':\\s*$', 'm'))[1].split(/^  [a-z-]+:\s*$/m)[0]);
  assert.match(reject, /if: inputs\.mode == 'diagnose' && \(github\.event_name != 'workflow_dispatch' \|\| github\.ref != 'refs\/heads\/main' \|\| !github\.ref_protected\)/);
  assert.match(reject, /run: exit 1/);
  assert.doesNotMatch(reject, /secrets\.|environment:|uses:/);
  assert.match(diagnose, /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' && github\.ref_protected && inputs\.mode == 'diagnose'/);
  assert.match(diagnose, /^    environment: railway-ci-read-diagnostic$/m);
  assert.match(diagnose, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(diagnose, /persist-credentials: false/);
  assert.match(diagnose, /RAILWAY_PRODUCTION_READ_TOKEN: \$\{\{ secrets\.RAILWAY_OPERATOR_READ_TOKEN \}\}/);
  assert.doesNotMatch(diagnose, /secrets\.RAILWAY_(?:API_TOKEN|TOKEN|PRODUCTION_READ_TOKEN)\b/);
  assert.doesNotMatch(discover, /environment:|RAILWAY_OPERATOR_READ_TOKEN|RAILWAY_PRODUCTION_READ_TOKEN/);
  assert.equal((workflow.match(/secrets\.RAILWAY_OPERATOR_READ_TOKEN\b/g) || []).length, 1);
  assert.equal((workflow.match(/^    environment:/gm) || []).length, 1);
});


test('rejects ambiguous or oversized raw diagnostic JSON without secret reflection or alternate probes', async () => {
  const scope = '{"data":{"projectToken":{"projectId":"expected-project","environmentId":"expected-environment"}}}';
  for (const [responses, stage, count] of [
    [[new Response('{"errors":[{"message":"Not Authorized"}],"errors":[],"data":{"variables":{}}}'), authorized()], 'telegram', 1],
    [[new Response('{"data":null,"d\\u0061ta":{"variables":{}}}'), authorized()], 'telegram', 1],
    [[denied(), new Response(scope.replace('"projectId":"expected-project"', '"projectId":"foreign","projectId":"expected-project"')), authorized(), authorized()], 'telegram', 2],
    [[authorized(), new Response(Buffer.concat([Buffer.from('{"data":{"variables":{"x":"'), Buffer.from([0xff]), Buffer.from('"}}}')]))], 'vk', 2],
    [[new Response('{"data":{"variables":{"x":"' + 'a'.repeat(8 * 1024 * 1024) + '"}}}'), authorized()], 'telegram', 1],
    [[new Response('{')], 'telegram', 1],
  ]) {
    const { fetchImpl, requests } = recorder(responses);
    const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
    assert.deepEqual(output, { status: 'transport_unavailable', stage, mutations: 0 });
    assert.equal(requests.length, count);
    assert.ok(!JSON.stringify(output).includes(secret));
    assert.ok(!JSON.stringify(output).includes('private-value-not-for-logs'));
    assert.ok(requests.every(x => !/mutation/i.test(JSON.parse(x.body).query)));
  }
});

test('requires completed HTTP 200 reads rather than arbitrary successful 2xx responses', async () => {
  const scope = status => result({ data: { projectToken: { projectId: production.projectId, environmentId: production.environmentId } } }, status);
  for (const [responses, stage, count] of [
    ...[201, 202, 206, 207].map(status => [[result({ data: { variables: {} } }, status), authorized()], 'telegram', 1]),
    [[authorized(), result({ data: { variables: {} } }, 206)], 'vk', 2],
    [[denied(), scope(202), authorized(), authorized()], 'telegram', 2],
    [[denied(), scope(200), result({ data: { variables: {} } }, 206), authorized()], 'telegram', 3],
    [[result({ errors: [{ message: 'Not Authorized' }] }, 202), scope(200), authorized(), authorized()], 'telegram', 1],
  ]) {
    const { fetchImpl, requests } = recorder(responses);
    const output = await diagnoseRailwayCiAccess({ token: secret, fetchImpl, production });
    assert.deepEqual(output, { status: 'api_response_unexpected', stage, mutations: 0 });
    assert.equal(requests.length, count);
    assert.ok(!JSON.stringify(output).includes(secret));
    assert.ok(!JSON.stringify(output).includes('private-value-not-for-logs'));
  }
});
