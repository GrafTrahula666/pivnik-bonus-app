#!/usr/bin/env node
// REL-01: read-only, fail-closed check of GitHub's *effective* rules on main.
// Never infer protection from a ruleset's name or repository settings alone.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseSyntheticJson } from './synthetic-staging-claim.mjs';

const REPO = 'GrafTrahula666/pivnik-bonus-app';
const BRANCH = 'main';
const REQUIRED_CHECK = 'Syntax, tests and dependency audit';
// Verified check-run app.id for GitHub Actions, not an installation ID.
const REQUIRED_CHECK_INTEGRATION_ID = 15368;
const isTrustedReleaseCheck = (check) => check?.context === REQUIRED_CHECK &&
  check.integration_id === REQUIRED_CHECK_INTEGRATION_ID;

export function evaluateEffectiveRules(rules) {
  if (!Array.isArray(rules)) return { ok: false, reasons: ['Effective rules response is not an array'] };
  const reasons = [];
  const reviews = rules.filter((rule) => rule?.type === 'pull_request');
  const reviewCount = Math.max(0, ...reviews.map((rule) =>
    Number(rule?.parameters?.required_approving_review_count) || 0));
  if (reviewCount < 1) reasons.push('No effective rule requiring an approving review');
  // Require an approving-review rule that also invalidates stale approvals.
  // A different rule with zero required approvals is not sufficient evidence.
  if (!reviews.some((rule) =>
    Number.isInteger(rule?.parameters?.required_approving_review_count) &&
    rule.parameters.required_approving_review_count >= 1 &&
    rule.parameters.dismiss_stale_reviews_on_push === true)) {
    reasons.push('No effective approving-review rule dismisses stale approvals on push');
  }

  const checks = rules.filter((rule) => rule?.type === 'required_status_checks');
  const contexts = checks.flatMap((rule) => Array.isArray(rule?.parameters?.required_status_checks)
    ? rule.parameters.required_status_checks.map((check) => check?.context)
    : []);
  if (!contexts.includes(REQUIRED_CHECK)) {
    reasons.push('Release gate job is not an effective required status check');
  }
  if (!checks.some((rule) => Array.isArray(rule?.parameters?.required_status_checks) &&
    rule.parameters.required_status_checks.some(isTrustedReleaseCheck))) {
    reasons.push('Release gate required check is not bound to GitHub Actions integration 15368');
  }
  // Without strict checks, GitHub may accept a green check from an outdated branch tip.
  // An exact-SHA release gate must be revalidated against current main before merge.
  if (!checks.some((rule) => rule?.parameters?.strict_required_status_checks_policy === true &&
    Array.isArray(rule.parameters.required_status_checks) &&
    rule.parameters.required_status_checks.some(isTrustedReleaseCheck))) {
    reasons.push('Release gate is not protected by strict up-to-date status checks');
  }
  if (!rules.some((rule) => rule?.type === 'deletion')) {
    reasons.push('No effective branch deletion protection');
  }
  if (!rules.some((rule) => rule?.type === 'non_fast_forward')) {
    reasons.push('No effective non-fast-forward (force-push) protection');
  }
  return { ok: reasons.length === 0, reasons, reviewCount, contexts };
}

const MAX_RULES_JSON_BYTES = 1024 * 1024;

async function githubRulesGet(token, url, fetchImpl) {
  if (!token) throw new Error('GITHUB_TOKEN required; refusing anonymous/inconclusive check');
  const signal = AbortSignal.timeout(10000);
  const response = await fetchImpl(url, {
    redirect: 'error',
    signal,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (response.ok !== true || response.status !== 200) throw new Error(`GitHub rules request failed: HTTP ${response.status}`);
  if (!response.body?.getReader) throw new Error('GitHub rules response body is unreadable');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new Error('Invalid response bytes');
      size += value.byteLength;
      if (size > MAX_RULES_JSON_BYTES) throw new Error('Response exceeds byte limit');
      chunks.push(Buffer.from(value));
    }
    return parseSyntheticJson(Buffer.concat(chunks, size), MAX_RULES_JSON_BYTES);
  } catch {
    throw new Error('GitHub rules response invalid or exceeds byte limit');
  } finally {
    try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
    reader.releaseLock();
  }
}

export async function fetchEffectiveRules(token, fetchImpl = fetch) {
  const url = `https://api.github.com/repos/${REPO}/rules/branches/${BRANCH}`;
  const rules = [];
  // A truncated first page is not complete evidence of all applicable rulesets.
  for (let page = 1; page <= 20; page++) {
    const batch = await githubRulesGet(token, `${url}?per_page=100&page=${page}`, fetchImpl);
    if (!Array.isArray(batch) || batch.length > 100) throw new Error('Malformed effective rules page');
    rules.push(...batch);
    if (batch.length < 100) return rules;
  }
  throw new Error('Effective rules pagination exceeded safety limit');
}

export async function verifyRulesetBypasses(rules, token, fetchImpl = fetch) {
  if (!Array.isArray(rules) || !rules.length) throw new Error('No effective ruleset provenance');
  const sources = new Map();
  for (const rule of rules) {
    const id = rule?.ruleset_id;
    const type = rule?.ruleset_source_type;
    const source = rule?.ruleset_source;
    if (!Number.isSafeInteger(id) || id <= 0 ||
        !['Repository', 'Organization', 'Enterprise'].includes(type) ||
        typeof source !== 'string' || !source.trim() ||
        (type === 'Repository' && source.toLowerCase() !== REPO.toLowerCase())) {
      throw new Error('Missing or invalid effective ruleset provenance');
    }
    const previous = sources.get(id);
    if (previous && (previous.type !== type || previous.source !== source)) {
      throw new Error('Conflicting effective ruleset provenance');
    }
    sources.set(id, { type, source });
  }
  for (const [id, expected] of sources) {
    const detail = await githubRulesGet(token,
      `https://api.github.com/repos/${REPO}/rulesets/${id}?includes_parents=true`, fetchImpl);
    if (detail?.id !== id || detail.source_type !== expected.type ||
        detail.source !== expected.source || detail.target !== 'branch' ||
        detail.enforcement !== 'active') {
      throw new Error(`Ruleset ${id} identity or active branch enforcement not confirmed`);
    }
    // Effective-rule and detail reads are not atomic. Reject a detail that
    // demonstrably cannot target main even when its rule bodies still match.
    // Leave GitHub-specific wildcard and default-branch matching to the
    // effective endpoint; do not approximate Ruby fnmatch locally.
    const ref = detail.conditions?.ref_name;
    const validPatterns = (values) => Array.isArray(values) &&
      values.every(value => typeof value === 'string' && value.trim() === value && value.length > 0);
    const mainRef = `refs/heads/${BRANCH}`;
    const isLiteral = (pattern) => pattern.startsWith('refs/') && !/[*?\[\]\\]/.test(pattern);
    if (!validPatterns(ref?.include) || !validPatterns(ref?.exclude) ||
        ref.include.length === 0 || ref.exclude.includes(mainRef) || ref.exclude.includes('~ALL') ||
        // Identical exclusions shadow every included pattern regardless of fnmatch semantics.
        ref.include.every(pattern => ref.exclude.includes(pattern)) ||
        (ref.include.every(isLiteral) && !ref.include.includes(mainRef))) {
      throw new Error(`Ruleset ${id} ref conditions contradict or do not establish main targeting`);
    }
    // GitHub omits bypass_actors without write access to the ruleset.
    // Never interpret an omitted field as an empty list or escalate CI privileges.
    if (!Array.isArray(detail.bypass_actors) || detail.bypass_actors.length !== 0) {
      throw new Error(`Ruleset ${id} has bypass actors or their absence is not verifiable`);
    }
    // Bind each effective rule to the corresponding ruleset detail, not just
    // its ID and bypass list. A stale effective response can otherwise attest
    // stronger rules than the current ruleset actually contains.
    const policyKey = (rule) => JSON.stringify(canonicalRuleValue({
      type: rule?.type, parameters: rule?.parameters,
    }));
    const expectedRules = rules.filter(rule => rule.ruleset_id === id);
    if (!Array.isArray(detail.rules) || expectedRules.some(rule =>
      typeof rule.type !== 'string' || !rule.type ||
      !detail.rules.some(candidate => policyKey(candidate) === policyKey(rule)))) {
      throw new Error(`Ruleset ${id} detail does not match effective rule policy`);
    }
  }
  return [...sources.keys()];
}

// Rule order and JSON object key order are not policy changes. Preserve all
// other fields, including provenance and parameters, in the comparison.
function canonicalRuleValue(value) {
  if (Array.isArray(value)) return value.map(canonicalRuleValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort()
      .map(key => [key, canonicalRuleValue(value[key])]));
  }
  return value;
}

function rulesFingerprint(rules) {
  return JSON.stringify(rules.map(rule =>
    JSON.stringify(canonicalRuleValue(rule))).sort());
}

// Re-read effective rules after checking their contributing rulesets. This
// catches observed policy drift during the separate bypass lookups, not an
// atomic snapshot or a guarantee against changes after this check returns.
export async function verifyLiveEffectiveRules(token, fetchImpl = fetch,
  deadlineSignal = AbortSignal.timeout(60000)) {
  // One deadline for both effective-rule reads and every contributing ruleset.
  // Keep the existing per-request timeout as an additional independent limit.
  const boundedFetch = (url, options) => {
    deadlineSignal.throwIfAborted();
    return fetchImpl(url, { ...options, signal: AbortSignal.any([options.signal, deadlineSignal]) });
  };
  const rules = await fetchEffectiveRules(token, boundedFetch);
  deadlineSignal.throwIfAborted();
  const result = evaluateEffectiveRules(rules);
  result.bypassEvidence = 'not-verified';
  if (!result.ok) return result;
  const before = rulesFingerprint(rules);
  const ids = await verifyRulesetBypasses(rules, token, boundedFetch);
  const current = await fetchEffectiveRules(token, boundedFetch);
  deadlineSignal.throwIfAborted();
  if (rulesFingerprint(current) !== before) {
    throw new Error('Effective main rules changed during bypass verification');
  }
  // A bypass-only change need not alter the effective rule list. Recheck all
  // contributing rulesets after the second effective-rules read, without
  // treating these independent observations as an atomic policy snapshot.
  await verifyRulesetBypasses(current, token, boundedFetch);
  deadlineSignal.throwIfAborted();
  result.verifiedRulesetIds = ids;
  result.bypassEvidence = 'verified-empty';
  return result;
}

async function main() {
  const file = process.argv[2];
  const live = !file || file === '--live';
  // A fixture only checks rule structure; it cannot prove live bypass policy.
  const result = live
    ? await verifyLiveEffectiveRules(process.env.GITHUB_TOKEN)
    : { ...evaluateEffectiveRules(JSON.parse(await readFile(file, 'utf8'))),
        bypassEvidence: 'not-verified' };
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`REL-01 effective rules preflight failed closed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
