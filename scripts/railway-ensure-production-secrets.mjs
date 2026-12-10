import { createHash, randomBytes } from 'node:crypto';
import { RAILWAY_PRODUCTION } from './railway-production-config.mjs';
import { parseSyntheticJson } from './synthetic-staging-claim.mjs';

const ENDPOINT = 'https://backboard.railway.com/graphql/v2';
const checkOnly = process.argv.includes('--check');
// Read-only CI has its own least-privilege credential; never use it for provisioning.
// Existing operator writes keep the original RAILWAY_API_TOKEN contract.
const tokenEnv = checkOnly ? 'RAILWAY_PRODUCTION_READ_TOKEN' : 'RAILWAY_API_TOKEN';
const TOKEN = String(process.env[tokenEnv] || '').trim();
const PROJECT_ID = RAILWAY_PRODUCTION.projectId;
const ENVIRONMENT_ID = RAILWAY_PRODUCTION.environmentId;
const SERVICES = Object.freeze({
  telegram: RAILWAY_PRODUCTION.services.telegram,
  vk: RAILWAY_PRODUCTION.services.vk
});

if (!TOKEN) {
  throw new Error(checkOnly
    ? 'RAILWAY_PRODUCTION_READ_TOKEN is required for --check; operator review required.'
    : 'RAILWAY_API_TOKEN is required.');
}

function digest(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
}

function strongSecret() {
  return randomBytes(48).toString('base64url');
}

// Account/workspace tokens use Bearer; project tokens require a separate header.
// Only the read-only --check path is allowed to detect and switch token type.
let variableReadHeader = 'authorization';
const PROJECT_TOKEN_SCOPE_QUERY = 'query DetectProjectToken { projectToken { projectId environmentId } }';

// Read-only gate uses the same strict JSON contract and byte budget as the
// operator diagnostic. Duplicate members must not overwrite an auth denial.
const MAX_CHECK_JSON_BYTES = 8 * 1024 * 1024;

async function readCheckJson(response, signal) {
  if (response.status !== 200 || !response.ok) {
    try { Promise.resolve(response.body?.cancel()).catch(() => {}); } catch {}
    return {};
  }
  if (!response.body?.getReader) return {};
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (!(value instanceof Uint8Array)) return {};
      size += value.byteLength;
      if (size > MAX_CHECK_JSON_BYTES) return {};
      chunks.push(Buffer.from(value));
    }
    return parseSyntheticJson(Buffer.concat(chunks, size), MAX_CHECK_JSON_BYTES);
  } catch {
    // Never log provider bytes, parser errors or credentials.
    return {};
  } finally {
    try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
    reader.releaseLock();
  }
}

async function railwayRequest(query, variables, headerName) {
  const signal = AbortSignal.timeout(30_000);
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    ...(checkOnly ? { redirect: 'error' } : {}),
    headers: {
      [headerName]: headerName === 'authorization' ? `Bearer ${TOKEN}` : TOKEN,
      'content-type': 'application/json',
      'user-agent': 'pivnik-production-secret-sync/1.0'
    },
    body: JSON.stringify({ query, variables }),
    signal
  });
  const payload = checkOnly
    ? await readCheckJson(response, signal)
    : await response.json().catch(() => ({}));
  return { response, payload };
}

// The read-only gate must reject malformed or partial GraphQL envelopes even
// when a provider also supplies seemingly valid variables. Never echo its body.
function readFailure({ response, payload }) {
  if (response.status === 429 || response.status >= 500) return 'transport_unavailable';
  if (response.status === 401 || response.status === 403) return 'authorization_unresolved';
  if (response.status !== 200 || !response.ok || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'api_response_unexpected';
  }
  const errors = payload.errors;
  if (errors !== undefined && !Array.isArray(errors)) return 'api_response_unexpected';
  if (errors?.length) {
    return errors.every(error => error?.message === 'Not Authorized')
      ? 'authorization_unresolved' : 'api_response_unexpected';
  }
  if (!payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
    return 'api_response_unexpected';
  }
  return null;
}

async function readRequest(query, variables, header) {
  try {
    return await railwayRequest(query, variables, header);
  } catch {
    throw new Error('Railway CI variable read transport_unavailable; operator review required.');
  }
}

async function graphql(query, variables = {}) {
  let result = checkOnly
    ? await readRequest(query, variables, variableReadHeader)
    : await railwayRequest(query, variables, variableReadHeader);
  const denial = checkOnly && readFailure(result) === 'authorization_unresolved';
  if (checkOnly && variableReadHeader === 'authorization' && denial && /^\s*query\b/i.test(query)) {
    // Classify the fallback read without exposing a provider response or claiming
    // that a rejected credential is necessarily invalid rather than under-scoped.
    let probe;
    try {
      probe = await railwayRequest(PROJECT_TOKEN_SCOPE_QUERY, {}, 'Project-Access-Token');
    } catch {
      throw new Error('Railway CI project-token scope probe transport_unavailable; operator review required.');
    }
    const probeFailure = readFailure(probe);
    if (probeFailure) {
      throw new Error(`Railway CI project-token scope probe ${probeFailure}; operator review required.`);
    }
    const scope = probe.payload.data.projectToken;
    if (typeof scope?.projectId !== 'string' || !scope.projectId
        || typeof scope?.environmentId !== 'string' || !scope.environmentId) {
      throw new Error('Railway CI project-token scope probe api_response_unexpected; operator review required.');
    }
    if (scope.projectId !== PROJECT_ID || scope.environmentId !== ENVIRONMENT_ID) {
      throw new Error('Railway CI token lacks verified production project/environment scope (scope_mismatch); operator review required.');
    }
    variableReadHeader = 'Project-Access-Token';
    result = await readRequest(query, variables, variableReadHeader);
  }
  if (checkOnly) {
    const failure = readFailure(result);
    if (failure) throw new Error(`Railway CI variable read ${failure}; operator review required.`);
    return result.payload.data;
  }
  if (!result.response.ok || result.payload.errors?.length) {
    // Never reflect provider GraphQL errors, environment values, or token material.
    throw new Error(`Railway CI authorization or read failed (HTTP ${result.response.status}); operator review required.`);
  }
  return result.payload.data;
}

async function variables(serviceId) {
  const data = await graphql(`
    query Variables($projectId: String!, $environmentId: String!, $serviceId: String!) {
      variables(
        projectId: $projectId
        environmentId: $environmentId
        serviceId: $serviceId
        unrendered: ${checkOnly ? 'false' : 'true'}
      )
    }
  `, { projectId: PROJECT_ID, environmentId: ENVIRONMENT_ID, serviceId });
  if (!data?.variables || typeof data.variables !== 'object' || Array.isArray(data.variables)) {
    throw new Error(`Railway returned invalid variables for ${serviceId}.`);
  }
  return data.variables;
}

async function upsert(serviceId, values) {
  const data = await graphql(`
    mutation VariableCollectionUpsert($input: VariableCollectionUpsertInput!) {
      variableCollectionUpsert(input: $input)
    }
  `, {
    input: {
      projectId: PROJECT_ID,
      environmentId: ENVIRONMENT_ID,
      serviceId,
      variables: values,
      skipDeploys: true
    }
  });
  if (data?.variableCollectionUpsert !== true) {
    throw new Error('Railway did not confirm variableCollectionUpsert.');
  }
}

const before = {
  telegram: await variables(SERVICES.telegram),
  vk: await variables(SERVICES.vk)
};

if (checkOnly) {
  // Normal releases verify the existing configuration and must never rotate a
  // session/tombstone secret. Provisioning remains a separate operator action.
  for (const [name, values] of Object.entries(before)) {
    // Railway environment values must be strings, never coerced JSON scalars/containers.
    const session = values.SESSION_SECRET;
    const tombstone = values.IDENTITY_TOMBSTONE_SECRET;
    if (typeof session !== 'string' || typeof tombstone !== 'string'
        || session.trim().length < 32 || tombstone.trim().length < 32 || session === tombstone) {
      throw new Error(`${name}: existing production secrets are missing, weak or identical; operator review required.`);
    }
    if (values.NODE_ENV !== 'production' || typeof values.ALLOW_DEMO !== 'string'
        || values.ALLOW_DEMO.toLowerCase() !== 'false') {
      throw new Error(`${name}: production environment/demo settings require operator review.`);
    }
  }
  for (const key of ['SESSION_SECRET', 'IDENTITY_TOMBSTONE_SECRET']) {
    if (before.telegram[key] !== before.vk[key]) {
      throw new Error(`Existing ${key} differs between services; operator review required.`);
    }
  }
  console.log(JSON.stringify({ ok: true, mode: 'check', checkedServices: ['telegram', 'vk'], mutations: 0 }));
} else {
  const sessionSecret = String(before.telegram.SESSION_SECRET || before.vk.SESSION_SECRET || '').trim() || strongSecret();
  const tombstoneSecret = String(before.telegram.IDENTITY_TOMBSTONE_SECRET || before.vk.IDENTITY_TOMBSTONE_SECRET || '').trim() || strongSecret();
  if (sessionSecret.length < 32 || tombstoneSecret.length < 32 || sessionSecret === tombstoneSecret) {
    throw new Error('Resolved production secrets are weak or identical.');
  }

  const common = {
    SESSION_SECRET: sessionSecret,
    IDENTITY_TOMBSTONE_SECRET: tombstoneSecret,
    NODE_ENV: 'production',
    ALLOW_DEMO: 'false'
  };

  await upsert(SERVICES.telegram, common);
  await upsert(SERVICES.vk, common);

  const after = {
    telegram: await variables(SERVICES.telegram),
    vk: await variables(SERVICES.vk)
  };
  for (const [key, value] of Object.entries(common)) {
    if (String(after.telegram[key] ?? '') !== String(value)
        || String(after.vk[key] ?? '') !== String(value)) {
      throw new Error(`Railway secret synchronization failed for ${key}.`);
    }
  }

  console.log(JSON.stringify({
    ok: true,
    generatedSessionSecret: !String(before.telegram.SESSION_SECRET || before.vk.SESSION_SECRET || '').trim(),
    generatedIdentityTombstoneSecret: !String(before.telegram.IDENTITY_TOMBSTONE_SECRET || before.vk.IDENTITY_TOMBSTONE_SECRET || '').trim(),
    sessionSecretFingerprint: digest(sessionSecret),
    identityTombstoneSecretFingerprint: digest(tombstoneSecret),
    synchronizedServices: ['telegram', 'vk'],
    deployTriggered: false
  }, null, 2));
}
