import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { RAILWAY_PRODUCTION } from '../scripts/railway-production-config.mjs';

const script = fileURLToPath(new URL('../scripts/railway-ensure-production-secrets.mjs', import.meta.url));

function installFixture() {
  const { FIXTURE_MODE: mode, FIXTURE_HEADER: header, FIXTURE_STAGE: stage,
    EXPECTED_PROJECT: projectId, EXPECTED_ENVIRONMENT: environmentId,
    EXPECTED_TELEGRAM: telegram, EXPECTED_VK: vk } = process.env;
  const token = 'fixture-read-token';
  const values = { SESSION_SECRET: 's'.repeat(48), IDENTITY_TOMBSTONE_SECRET: 't'.repeat(48), NODE_ENV: 'production', ALLOW_DEMO: 'false' };
  let requests = 0;
  let reads = 0;
  const json = data => new Response(JSON.stringify(data));
  const valid = () => json({ data: { variables: values } });
  globalThis.fetch = async (url, options) => {
    requests++;
    if (url !== 'https://backboard.railway.com/graphql/v2' || options.redirect !== 'error') throw new Error('UNSAFE_FIXTURE_REQUEST');
    const { query, variables } = JSON.parse(options.body);
    if (!/^\s*query\b/.test(query) || /mutation/i.test(query)) throw new Error('UNSAFE_FIXTURE_REQUEST');
    const isProject = options.headers['Project-Access-Token'] === token;
    const isBearer = options.headers.authorization === `Bearer ${token}`;
    if (isProject === isBearer) throw new Error('UNSAFE_FIXTURE_REQUEST');
    if (query.includes('projectToken')) {
      if (!isProject || header !== 'project' || requests !== 2) throw new Error('UNSAFE_FIXTURE_REQUEST');
      const scope = JSON.stringify({ data: { projectToken: { projectId, environmentId } } });
      return new Response(mode === 'scope_duplicate' ? scope.replace('"projectId":', '"projectId":"foreign-fixture","projectId":') : scope);
    }
    if (!query.includes('unrendered: false') || variables.projectId !== projectId || variables.environmentId !== environmentId) throw new Error('UNSAFE_FIXTURE_REQUEST');
    if (header === 'project' && isBearer && requests === 1 && variables.serviceId === telegram) {
      return json({ errors: [{ message: 'Not Authorized' }] });
    }
    if ((header === 'project') !== isProject) throw new Error('UNSAFE_FIXTURE_REQUEST');
    reads++;
    if (variables.serviceId !== (reads === 1 ? telegram : vk) || reads > 2) throw new Error('UNSAFE_FIXTURE_REQUEST');
    if (mode === 'valid' || mode === 'scope_duplicate' || (stage === 'second' && reads === 1)) return valid();
    const raw = JSON.stringify({ data: { variables: values } });
    if (mode === 'duplicate_errors') return new Response(raw.replace('{"data":', '{"errors":[{"message":"Not Authorized"}],"errors":[],"data":'));
    if (mode === 'escaped_data') return new Response(raw.replace('{"data":', '{"data":null,"d' + String.fromCharCode(92) + 'u0061ta":'));
    if (mode === 'duplicate_secret') return new Response(raw.replace('"SESSION_SECRET":', '"SESSION_SECRET":"private-invalid","SESSION_SECRET":'));
    if (mode === 'invalid_utf8') {
      return new Response(Buffer.concat([Buffer.from(raw.slice(0, -3) + ',"extra":"'), Buffer.from([0xff]), Buffer.from('"}}}')]));
    }
    if (mode === 'oversized') return json({ data: { variables: { ...values, extra: 'x'.repeat(8 * 1024 * 1024) } } });
    throw new Error('UNSAFE_FIXTURE_REQUEST');
  };
  process.on('exit', () => { console.error('fixture_requests=' + requests + ';reads=' + reads); });
}

test('read-only secret gate rejects ambiguous and oversized raw Railway responses', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'railway-raw-check-'));
  const fixture = join(temporary, 'fixture.mjs');
  try {
    await writeFile(fixture, `(${installFixture.toString()})();\n`);
    const run = (mode, header, stage = 'first') => spawnSync(process.execPath,
      ['--import', fixture, script, '--check'], {
        encoding: 'utf8', timeout: 8000,
        env: { PATH: process.env.PATH, RAILWAY_PRODUCTION_READ_TOKEN: 'fixture-read-token',
          RAILWAY_API_TOKEN: 'unused-operator-token', FIXTURE_MODE: mode, FIXTURE_HEADER: header, FIXTURE_STAGE: stage,
          EXPECTED_PROJECT: RAILWAY_PRODUCTION.projectId, EXPECTED_ENVIRONMENT: RAILWAY_PRODUCTION.environmentId,
          EXPECTED_TELEGRAM: RAILWAY_PRODUCTION.services.telegram, EXPECTED_VK: RAILWAY_PRODUCTION.services.vk }
      });
    const scenarios = ['duplicate_errors', 'escaped_data', 'duplicate_secret', 'invalid_utf8', 'oversized'];
    for (const header of ['bearer', 'project']) {
      const overhead = header === 'project' ? 2 : 0;
      const valid = run('valid', header);
      assert.equal(valid.error, undefined);
      assert.equal(valid.status, 0, header);
      assert.deepEqual(JSON.parse(valid.stdout), { ok: true, mode: 'check', checkedServices: ['telegram', 'vk'], mutations: 0 });
      assert.equal(valid.stderr.trim(), `fixture_requests=${overhead + 2};reads=2`);
      for (const stage of ['first', 'second']) {
        for (const mode of scenarios) {
          const label = [header, stage, mode].join('/');
          const reads = stage === 'first' ? 1 : 2;
          const child = run(mode, header, stage);
          assert.equal(child.error, undefined, label);
          assert.equal(child.status, 1, label);
          assert.equal(child.stdout, '', label);
          assert.match(child.stderr, /Railway CI variable read api_response_unexpected; operator review required/, label);
          assert.ok(child.stderr.includes(`fixture_requests=${overhead + reads};reads=${reads}`), label);
          assert.doesNotMatch(child.stderr, /UNSAFE_FIXTURE_REQUEST|fixture-read-token|unused-operator-token|private-invalid|s{16}|t{16}|Synthetic claim blocked/, label);
        }
      }
    }
    const scope = run('scope_duplicate', 'project');
    assert.equal(scope.error, undefined);
    assert.equal(scope.status, 1);
    assert.equal(scope.stdout, '');
    assert.match(scope.stderr, /Railway CI project-token scope probe api_response_unexpected; operator review required/);
    assert.ok(scope.stderr.includes('fixture_requests=2;reads=0'));
    assert.doesNotMatch(scope.stderr, /foreign-fixture|fixture-read-token|unused-operator-token|Synthetic claim blocked|UNSAFE_FIXTURE_REQUEST/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
