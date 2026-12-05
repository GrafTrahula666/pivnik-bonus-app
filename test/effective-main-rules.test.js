import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEffectiveRules, fetchEffectiveRules, verifyRulesetBypasses, verifyLiveEffectiveRules } from '../scripts/check-effective-main-rules.mjs';

const protectedMain = [
  { type: 'pull_request', parameters: {
    required_approving_review_count: 1,
    dismiss_stale_reviews_on_push: true,
  } },
  { type: 'required_status_checks', parameters: {
    strict_required_status_checks_policy: true,
    required_status_checks: [{ context: 'Syntax, tests and dependency audit', integration_id: 15368 }],
  } },
  { type: 'deletion' },
  { type: 'non_fast_forward' },
];

test('effective rules: accepts actual review, release job and deletion protections', () => {
  assert.equal(evaluateEffectiveRules(protectedMain).ok, true);
});

test('effective rules: empty ruleset includes cannot masquerade as branch protection', () => {
  const result = evaluateEffectiveRules([]);
  assert.equal(result.ok, false);
  assert.deepEqual(result.reasons, [
    'No effective rule requiring an approving review',
    'No effective approving-review rule dismisses stale approvals on push',
    'Release gate job is not an effective required status check',
    'Release gate required check is not bound to GitHub Actions integration 15368',
    'Release gate is not protected by strict up-to-date status checks',
    'No effective branch deletion protection',
    'No effective non-fast-forward (force-push) protection',
  ]);
});

test('effective rules: COMMENT review does not meet required approval count', () => {
  const rules = protectedMain.map((r) => r.type === 'pull_request'
    ? { ...r, parameters: { required_approving_review_count: 0 } } : r);
  assert.equal(evaluateEffectiveRules(rules).ok, false);
});

test('effective rules: stale approval dismissal explicitly disabled fails closed', () => {
  const rules = protectedMain.map((rule) => rule.type === 'pull_request'
    ? { ...rule, parameters: { ...rule.parameters, dismiss_stale_reviews_on_push: false } }
    : rule);
  const result = evaluateEffectiveRules(rules);
  assert.equal(result.ok, false);
  assert.match(result.reasons.join(' '), /dismisses stale approvals/);
});

test('effective rules: missing or non-boolean stale dismissal fails closed', () => {
  for (const value of [undefined, null, 'true', 1]) {
    const rules = protectedMain.map((rule) => rule.type === 'pull_request'
      ? { ...rule, parameters: { ...rule.parameters, dismiss_stale_reviews_on_push: value } }
      : rule);
    assert.equal(evaluateEffectiveRules(rules).ok, false);
  }
});

test('effective rules: dismissal on a zero-approval rule does not prove review freshness', () => {
  const rules = protectedMain.map((rule) => rule.type === 'pull_request'
    ? { ...rule, parameters: { ...rule.parameters, dismiss_stale_reviews_on_push: false } }
    : rule);
  rules.push({ type: 'pull_request', parameters: {
    required_approving_review_count: 0,
    dismiss_stale_reviews_on_push: true,
  } });
  assert.equal(evaluateEffectiveRules(rules).ok, false);
});

test('effective rules: malformed approving review count cannot establish freshness', () => {
  const rules = protectedMain.map((rule) => rule.type === 'pull_request'
    ? { ...rule, parameters: { ...rule.parameters, required_approving_review_count: '1' } }
    : rule);
  assert.equal(evaluateEffectiveRules(rules).ok, false);
});

test('effective rules: valid freshness policy remains sufficient with unrelated review rules', () => {
  const rules = [...protectedMain, { type: 'pull_request', parameters: {
    required_approving_review_count: 0,
    dismiss_stale_reviews_on_push: false,
  } }];
  assert.equal(evaluateEffectiveRules(rules).ok, true);
});

test('effective rules: unrelated successful status is not a required release gate', () => {
  const rules = protectedMain.map((r) => r.type === 'required_status_checks'
    ? { ...r, parameters: { required_status_checks: [{ context: 'Other CI' }] } } : r);
  assert.match(evaluateEffectiveRules(rules).reasons.join(' '), /Release gate/);
});

test('effective rules: a green release check on a stale branch is insufficient', () => {
  const rules = protectedMain.map((rule) => rule.type === 'required_status_checks'
    ? { ...rule, parameters: { ...rule.parameters, strict_required_status_checks_policy: false } }
    : rule);
  const result = evaluateEffectiveRules(rules);
  assert.equal(result.ok, false);
  assert.match(result.reasons.join(' '), /strict up-to-date/);
});

test('effective rules: strict policy on an unrelated check does not protect release gate', () => {
  const rules = protectedMain.map((rule) => rule.type === 'required_status_checks'
    ? { ...rule, parameters: { ...rule.parameters, strict_required_status_checks_policy: false } }
    : rule);
  rules.push({ type: 'required_status_checks', parameters: {
    strict_required_status_checks_policy: true,
    required_status_checks: [{ context: 'Other CI' }],
  } });
  assert.equal(evaluateEffectiveRules(rules).ok, false);
});

test('effective rules: missing deletion protection fails closed', () => {
  const result = evaluateEffectiveRules(protectedMain.filter((rule) => rule.type !== 'deletion'));
  assert.equal(result.ok, false);
  assert.deepEqual(result.reasons, ['No effective branch deletion protection']);
});

test('effective rules: malformed API response fails closed', () => {
  assert.equal(evaluateEffectiveRules({ rules: protectedMain }).ok, false);
});

test('live request: missing token never calls network', async () => {
  await assert.rejects(fetchEffectiveRules('', () => { throw Error('unexpected fetch'); }), /GITHUB_TOKEN required/);
});

test('live request: API 403 fails closed without printing token', async () => {
  await assert.rejects(fetchEffectiveRules('private-token', async () => ({ ok: false, status: 403 })), /HTTP 403/);
});

test('live request: uses branch effective rules endpoint', async () => {
  let requestedUrl;
  const rules = await fetchEffectiveRules('private-token', async (url, options) => {
    requestedUrl = url;
    assert.equal(options.headers.Authorization, 'Bearer private-token');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(JSON.stringify(protectedMain));
  });
  assert.match(requestedUrl, /\/rules\/branches\/main\?per_page=100&page=1$/);
  assert.equal(evaluateEffectiveRules(rules).ok, true);
});

const withStatusChecks = (checks, strict = true) => protectedMain.map((rule) =>
  rule.type === 'required_status_checks' ? { ...rule, parameters: {
    strict_required_status_checks_policy: strict, required_status_checks: checks,
  } } : rule);

test('effective rules: matching name from another integration fails closed', () => {
  const result = evaluateEffectiveRules(withStatusChecks([
    { context: 'Syntax, tests and dependency audit', integration_id: 99999 },
  ]));
  assert.equal(result.ok, false);
  assert.match(result.reasons.join(' '), /not bound to GitHub Actions/);
});

test('effective rules: missing, unrestricted or malformed integration ID fails closed', () => {
  for (const integration_id of [undefined, null, -1, 0, '15368', true, 15368.5]) {
    assert.equal(evaluateEffectiveRules(withStatusChecks([
      { context: 'Syntax, tests and dependency audit', integration_id },
    ])).ok, false);
  }
});

test('effective rules: trusted integration on an unrelated context cannot prove release check', () => {
  assert.equal(evaluateEffectiveRules(withStatusChecks([
    { context: 'Other CI', integration_id: 15368 },
    { context: 'Syntax, tests and dependency audit', integration_id: 99999 },
  ])).ok, false);
});

test('effective rules: strict policy must belong to the trusted release check', () => {
  const rules = withStatusChecks([
    { context: 'Syntax, tests and dependency audit', integration_id: 15368 },
  ], false);
  rules.push({ type: 'required_status_checks', parameters: {
    strict_required_status_checks_policy: true,
    required_status_checks: [{ context: 'Syntax, tests and dependency audit', integration_id: 99999 }],
  } });
  const result = evaluateEffectiveRules(rules);
  assert.equal(result.ok, false);
  assert.match(result.reasons.join(' '), /strict up-to-date/);
});

test('effective rules: malformed strict check list fails closed without throwing', () => {
  for (const checks of [null, {}, 'Syntax, tests and dependency audit']) {
    assert.equal(evaluateEffectiveRules(withStatusChecks(checks)).ok, false);
  }
});

test('effective rules: missing force-push protection fails closed independently of deletion', () => {
  const result = evaluateEffectiveRules(protectedMain.filter((rule) => rule.type !== 'non_fast_forward'));
  assert.equal(result.ok, false);
  assert.deepEqual(result.reasons, ['No effective non-fast-forward (force-push) protection']);
});

test('effective rules: unrelated or malformed rules cannot substitute for force-push protection', () => {
  const rules = protectedMain.filter((rule) => rule.type !== 'non_fast_forward');
  for (const replacement of [null, {}, { type: 'non_fast_forward_disabled' },
    { type: 'deletion', parameters: { type: 'non_fast_forward' } }, { type: 'NON_FAST_FORWARD' }]) {
    const result = evaluateEffectiveRules([...rules, replacement]);
    assert.equal(result.ok, false);
    assert.deepEqual(result.reasons, ['No effective non-fast-forward (force-push) protection']);
  }
});

const provenance = (id, source = 'GrafTrahula666/pivnik-bonus-app', type = 'Repository') =>
  ({ ruleset_id: id, ruleset_source: source, ruleset_source_type: type });
const detailFor = (rule, bypass_actors = [], effectiveRules = [rule]) => ({
  id: rule.ruleset_id, source: rule.ruleset_source, source_type: rule.ruleset_source_type,
  target: 'branch', enforcement: 'active', bypass_actors,
  conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
  rules: effectiveRules.filter(item => item.ruleset_id === rule.ruleset_id)
    .map(({ type, parameters }) => ({ type, parameters })),
});
const response = (body) => new Response(JSON.stringify(body));

test('live bypass: verifies every distinct contributing ruleset including inherited ones', async () => {
  const a = { type: 'deletion', ...provenance(42) };
  const b = { type: 'non_fast_forward', ...provenance(73, 'example-org', 'Organization') };
  const calls = [];
  const ids = await verifyRulesetBypasses([a, a, b], 'fixture-token', async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    return response(detailFor(url.includes('/42?') ? a : b));
  });
  assert.deepEqual(ids, [42, 73]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => url.endsWith('?includes_parents=true')));
});

test('live bypass: every bypass mode, even on a second ruleset, fails closed', async () => {
  const a = { type: 'deletion', ...provenance(42) };
  const b = { type: 'non_fast_forward', ...provenance(73, 'example-org', 'Organization') };
  for (const bypass_mode of ['always', 'pull_request', 'exempt']) {
    await assert.rejects(verifyRulesetBypasses([a, b], 'fixture-token', async url =>
      response(url.includes('/42?') ? detailFor(a) :
        detailFor(b, [{ actor_id: 7, actor_type: 'Team', bypass_mode }]))), /Ruleset 73.*bypass/);
  }
});

test('live bypass: omitted, null or malformed bypass list never means empty', async () => {
  const a = { type: 'deletion', ...provenance(42) };
  for (const invalid of [undefined, null, {}, '', false]) {
    await assert.rejects(verifyRulesetBypasses([a], 'fixture-token', async () =>
      response({ ...detailFor(a), bypass_actors: invalid })), /absence is not verifiable/);
  }
});

test('live bypass: missing, foreign or conflicting provenance rejects before network', async () => {
  const a = { type: 'deletion', ...provenance(42) };
  for (const rules of [[], [{}], [provenance('42')], [provenance(0)],
    [provenance(42, 'other/repo')], [a, provenance(42, 'org', 'Organization')]]) {
    await assert.rejects(verifyRulesetBypasses(rules, 'fixture-token',
      () => { throw Error('unexpected network'); }), /provenance/);
  }
});

test('live bypass: wrong identity, source, target, inactive policy or HTTP denial blocks', async () => {
  const a = { type: 'deletion', ...provenance(42) };
  for (const override of [{ id: 43 }, { source: 'other/repo' }, { source_type: 'Organization' },
    { target: 'tag' }, { enforcement: 'evaluate' }, { enforcement: 'disabled' }]) {
    await assert.rejects(verifyRulesetBypasses([a], 'fixture-token', async () =>
      response({ ...detailFor(a), ...override })), /identity or active/);
  }
  await assert.rejects(verifyRulesetBypasses([a], 'fixture-token', async () =>
    ({ ok: false, status: 403 })), /HTTP 403/);
});

test('live rules: pagination includes rulesets beyond the first 100 rules', async () => {
  const a = { type: 'deletion', ...provenance(42) };
  const b = { type: 'non_fast_forward', ...provenance(73) };
  const rules = await fetchEffectiveRules('fixture-token', async url =>
    response(url.endsWith('page=1') ? Array(100).fill(a) : [b]));
  assert.equal(rules.length, 101);
  assert.deepEqual(rules.at(-1), b);
});

test('live rules: malformed or endless pagination fails closed', async () => {
  await assert.rejects(fetchEffectiveRules('fixture-token', async () => response({})), /Malformed/);
  await assert.rejects(fetchEffectiveRules('fixture-token', async () =>
    response(Array(100).fill(provenance(42)))), /pagination exceeded/);
});

test('live rules: unchanged effective policies pass after bypass verification', async () => {
  const rules = protectedMain.map(rule => ({ ...rule, ...provenance(42) }));
  let reads = 0;
  let detailReads = 0;
  const result = await verifyLiveEffectiveRules('fixture-token', async url => {
    if (url.includes('/rulesets/42?')) {
      detailReads++;
      return response(detailFor(rules[0], [], rules));
    }
    reads++;
    return response(reads === 1 ? rules : [...rules].reverse().map(rule =>
      Object.fromEntries(Object.entries(rule).reverse())));
  });
  assert.equal(result.ok, true);
  assert.equal(result.bypassEvidence, 'verified-empty');
  assert.deepEqual(result.verifiedRulesetIds, [42]);
  assert.equal(reads, 2);
  assert.equal(detailReads, 2);
});

test('live rules: policy drift after bypass lookup fails closed', async () => {
  const rules = protectedMain.map(rule => ({ ...rule, ...provenance(42) }));
  const changed = [
    rules.filter(rule => rule.type !== 'non_fast_forward'),
    rules.map(rule => ({ ...rule, ...provenance(43) })),
    rules.map(rule => rule.type === 'pull_request'
      ? { ...rule, parameters: { ...rule.parameters, required_approving_review_count: 2 } } : rule),
  ];
  for (const finalRules of changed) {
    let reads = 0;
    await assert.rejects(verifyLiveEffectiveRules('fixture-token', async url =>
      url.includes('/rulesets/42?') ? response(detailFor(rules[0], [], rules)) :
        response(++reads === 1 ? rules : finalRules)), /rules changed during bypass verification/);
    assert.equal(reads, 2);
  }
});

test('live rules: unavailable final policy read cannot attest an earlier snapshot', async () => {
  const rules = protectedMain.map(rule => ({ ...rule, ...provenance(42) }));
  let reads = 0;
  await assert.rejects(verifyLiveEffectiveRules('fixture-token', async url =>
    url.includes('/rulesets/42?') ? response(detailFor(rules[0], [], rules)) :
      ++reads === 1 ? response(rules) : { ok: false, status: 403 }), /HTTP 403/);
  assert.equal(reads, 2);
});

test('live rules: both rounds independently verify every contributing ruleset', async () => {
  const rules = protectedMain.map((rule, index) => ({ ...rule, ...provenance(index < 2 ? 42 : 73) }));
  let rounds = 0;
  const detailReads = new Map();
  const result = await verifyLiveEffectiveRules('fixture-token', async url => {
    if (url.includes('/rules/branches/main?')) {
      rounds++;
      return response(rounds === 1 ? rules : [...rules].reverse());
    }
    const rule = rules.find(r => url.includes('/rulesets/' + r.ruleset_id + '?'));
    detailReads.set(rule.ruleset_id, (detailReads.get(rule.ruleset_id) ?? 0) + 1);
    return response(detailFor(rule, [], rules));
  });
  assert.equal(result.ok, true);
  assert.equal(result.bypassEvidence, 'verified-empty');
  assert.equal(rounds, 2);
  assert.deepEqual([...detailReads].sort(), [[42, 2], [73, 2]]);
});

test('live rules: stable effective list cannot mask a changed second-round bypass read', async () => {
  const rules = protectedMain.map((rule, index) => ({ ...rule, ...provenance(index < 2 ? 42 : 73) }));
  const cases = [
    [rule => response(detailFor(rule, [{ actor_id: 7, actor_type: 'Team', bypass_mode: 'always' }], rules)), /Ruleset 73.*bypass/],
    [rule => response({ ...detailFor(rule, [], rules), bypass_actors: undefined }), /Ruleset 73.*absence is not verifiable/],
    [() => ({ ok: false, status: 403 }), /HTTP 403/],
    [rule => response({ ...detailFor(rule, [], rules), enforcement: 'disabled' }), /Ruleset 73.*identity or active/],
  ];
  for (const [override, error] of cases) {
    let rounds = 0;
    await assert.rejects(verifyLiveEffectiveRules('fixture-token', async url => {
      if (url.includes('/rules/branches/main?')) {
        rounds++;
        return response(rules);
      }
      const rule = rules.find(r => url.includes('/rulesets/' + r.ruleset_id + '?'));
      return rounds === 2 && rule.ruleset_id === 73 ? override(rule) : response(detailFor(rule, [], rules));
    }), error);
    assert.equal(rounds, 2);
  }
});

test('live rules: effective policy must match its contributing ruleset detail in both rounds', async () => {
  const rules = protectedMain.map(rule => ({ ...rule, ...provenance(42) }));
  const detail = detailFor(rules[0], [], rules);
  const weakened = detail.rules.map(rule => rule.type === 'required_status_checks'
    ? { ...rule, parameters: { ...rule.parameters, strict_required_status_checks_policy: false } }
    : rule);
  const cases = [
    { ...detail, rules: weakened },
    { ...detail, rules: detail.rules.filter(rule => rule.type !== 'pull_request') },
    { ...detail, rules: undefined },
    { ...detail, rules: {} },
  ];
  for (const bad of cases) {
    for (const failRound of [1, 2]) {
      let reads = 0;
      await assert.rejects(verifyLiveEffectiveRules('fixture-token', async url =>
        url.includes('/rulesets/42?') ? response(++reads === failRound ? bad : detail) :
          response(rules)), /Ruleset 42 detail does not match effective rule policy/);
      assert.equal(reads, failRound);
    }
  }
});

test('live rules: matching ruleset detail tolerates rule and object-key reordering', async () => {
  const rules = protectedMain.map(rule => ({ ...rule, ...provenance(42) }));
  const detail = detailFor(rules[0], [], rules);
  const reordered = [...detail.rules].reverse().map(rule =>
    Object.fromEntries(Object.entries(rule).reverse()));
  let reads = 0;
  const result = await verifyLiveEffectiveRules('fixture-token', async url =>
    url.includes('/rulesets/42?') ? response(++reads === 1 ? detail :
      { ...detail, rules: reordered }) : response(rules));
  assert.equal(result.ok, true);
  assert.equal(reads, 2);
});


test('live rules: conflicting duplicate bypass policy in raw JSON never attests empty bypasses', async () => {
  const rule = { type: 'deletion', ...provenance(42) };
  const clean = JSON.stringify(detailFor(rule));
  for (const key of ['bypass_actors', 'bypass_\\u0061ctors']) {
    const conflicting = '{"' + key + '":[{"actor_id":7,"actor_type":"Team","bypass_mode":"always"}],' + clean.slice(1);
    await assert.rejects(verifyRulesetBypasses([rule], 'fixture-token',
      async () => new Response(conflicting)), /GitHub rules response invalid/);
  }
  assert.deepEqual(await verifyRulesetBypasses([rule], 'fixture-token',
    async () => new Response(clean)), [42]);
});

test('live rules: malformed, ambiguous or oversized raw responses fail closed', async () => {
  const cases = [
    '[{"ruleset_id":42.00000000000000001}]',
    '[{"type":"deletion","type":"non_fast_forward"}]',
    Buffer.concat([Buffer.from('[{"type":"'), Buffer.from([0xff]), Buffer.from('"}]')]),
    '["' + 'a'.repeat(1024 * 1024) + '"]',
    '[',
  ];
  for (const raw of cases) {
    await assert.rejects(fetchEffectiveRules('fixture-token',
      async () => new Response(raw)), /GitHub rules response invalid/);
  }
});

// Shared live-verification deadline: deterministic cancellation at each phase.
{
const rules = [
  { type: 'pull_request', parameters: { required_approving_review_count: 1, dismiss_stale_reviews_on_push: true } },
  { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true,
    required_status_checks: [{ context: 'Syntax, tests and dependency audit', integration_id: 15368 }] } },
  { type: 'deletion' }, { type: 'non_fast_forward' },
].map(rule => ({ ...rule, ruleset_id: 42, ruleset_source_type: 'Repository', ruleset_source: 'GrafTrahula666/pivnik-bonus-app' }));
const detail = { id: 42, source_type: 'Repository', source: 'GrafTrahula666/pivnik-bonus-app', target: 'branch', enforcement: 'active', bypass_actors: [], conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } }, rules: rules.map(({type,parameters})=>({type,parameters})) };
const reply = url => new Response(JSON.stringify(url.includes('/rulesets/') ? detail : rules));
test('live deadline: valid policy with unexpired shared deadline passes', async () => {
  const controller = new AbortController(); let calls = 0;
  const result = await verifyLiveEffectiveRules('fixture', async (url, options) => { calls++; assert.ok(options.signal instanceof AbortSignal); return reply(url); }, controller.signal);
  assert.equal(result.bypassEvidence, 'verified-empty'); assert.equal(calls, 4);
});
test('live deadline: expired before first request blocks without network', async () => {
  const controller = new AbortController(); controller.abort(); let calls = 0;
  await assert.rejects(verifyLiveEffectiveRules('fixture', async url => { calls++; return reply(url); }, controller.signal), { name: 'AbortError' });
  assert.equal(calls, 0);
});
for (const stopAt of [1, 2, 3, 4]) {
  test(`live deadline: expiry at request ${stopAt} prevents successful attestation`, async () => {
    const controller = new AbortController(); let calls = 0; let signal;
    await assert.rejects(verifyLiveEffectiveRules('fixture', async (url, options) => {
      calls++; if (calls === stopAt) { signal = options.signal; controller.abort(); }
      return reply(url);
    }, controller.signal), { name: 'AbortError' });
    assert.equal(calls, stopAt); assert.equal(signal.aborted, true);
  });
}
}

test('live ref conditions: corroborate main targeting without approximating GitHub fnmatch', async () => {
  const rules = protectedMain.map(rule => ({ ...rule, ...provenance(42) }));
  for (const ref_name of [
    { include: ['refs/heads/main'], exclude: [] },
    { include: ['~ALL'], exclude: ['refs/heads/dev'] },
    { include: ['refs/heads/*'], exclude: [] },
    { include: ['~DEFAULT_BRANCH'], exclude: [] },
    { include: ['refs/heads/main', 'refs/heads/release/*'], exclude: ['refs/heads/release/*'] },
  ]) {
    const detail = { ...detailFor(rules[0], [], rules), conditions: { ref_name } };
    const result = await verifyLiveEffectiveRules('fixture-token', async url =>
      response(url.includes('/rulesets/42?') ? detail : rules));
    assert.equal(result.bypassEvidence, 'verified-empty');
  }
});

test('live ref conditions: contradictory or malformed targeting fails in either detail round', async () => {
  const rules = protectedMain.map(rule => ({ ...rule, ...provenance(42) }));
  const detail = detailFor(rules[0], [], rules);
  const cases = [
    undefined,
    { ref_name: { include: [], exclude: [] } },
    { ref_name: { include: ['refs/heads/dev'], exclude: [] } },
    { ref_name: { include: ['~ALL'], exclude: ['refs/heads/main'] } },
    { ref_name: { include: ['refs/heads/main'], exclude: ['~ALL'] } },
    { ref_name: { include: [true], exclude: [] } },
    { ref_name: { include: ['refs/heads/main'] } },
    { ref_name: { include: [' '], exclude: [] } },
    { ref_name: { include: ['refs/heads/*'], exclude: ['refs/heads/*'] } },
    { ref_name: { include: ['refs/heads/m*', 'refs/heads/*in'], exclude: ['refs/heads/*in', 'refs/heads/m*', 'refs/heads/dev'] } },
    { ref_name: { include: ['refs/heads/m*', 'refs/heads/m*'], exclude: ['refs/heads/m*'] } },
  ];
  for (const conditions of cases) {
    for (const failRound of [1, 2]) {
      let reads = 0;
      await assert.rejects(verifyLiveEffectiveRules('fixture-token', async url =>
        url.includes('/rulesets/42?') ? response(++reads === failRound ? { ...detail, conditions } : detail) :
          response(rules)), /Ruleset 42 ref conditions/);
      assert.equal(reads, failRound);
    }
  }
});

/* Both GitHub GET endpoints must return a completed HTTP 200 response.
 * A valid-shaped partial/accepted response cannot attest main protection. */
{
  const rules = protectedMain.map(rule => ({ ...rule, ...provenance(42) }));
  const detail = detailFor(rules[0], [], rules);
  const statuses = [201, 202, 203, 204, 205, 206, 207, 208, 226, 403, 503];
  const replyWithStatus = (url, status) => new Response(
    [204, 205].includes(status) ? null : JSON.stringify(url.includes('/rulesets/42?') ? detail : rules),
    { status });
  test('live rules: all four completed HTTP 200 reads attest only the fixture policy', async () => {
    let calls = 0;
    const result = await verifyLiveEffectiveRules('fixture-token', async url => {
      calls++;
      return replyWithStatus(url, 200);
    });
    assert.equal(result.ok, true);
    assert.equal(result.bypassEvidence, 'verified-empty');
    assert.equal(calls, 4);
  });
  for (const phase of [1, 2, 3, 4]) {
    test(`live rules: non-200 response at verification phase ${phase} fails closed`, async () => {
      for (const status of statuses) {
        let calls = 0;
        await assert.rejects(verifyLiveEffectiveRules('fixture-token', async url =>
          replyWithStatus(url, ++calls === phase ? status : 200)),
        new RegExp(`HTTP ${status}`));
        assert.equal(calls, phase);
      }
    });
  }
}
