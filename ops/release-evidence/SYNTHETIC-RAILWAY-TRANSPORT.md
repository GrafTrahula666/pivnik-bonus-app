# Synthetic Railway connector transport (Draft)

This module binds the existing Railway readback to a trusted, already authenticated connector dispatcher. It is not a Railway credential issuer, a standalone HTTP client or a proof of token permissions. The operator binds an independently verified staging-scoped read-only connection outside the module. Never bind a production or deployment credential. The dispatcher is trusted code, not user input; map the four literal operation names only to the corresponding Railway read operations. Do not route arbitrary tool names or URLs.

The exported factory exposes only describeEnvironment, describeService, environmentStatus and listDeployments, with the fixed isolated canary project/environment/service, includeSuccessful=true and limit=1. It reconstructs immutable arguments, rejects extra options (including account, credential and scope overrides), caps the returned JSON at 262144 UTF-16 code units, validates the outer response envelope and sanitizes errors. The deeper evidence checks remain in synthetic-staging-railway-readback.mjs. The default 8-second deadline rejects late results; it cannot cancel an already dispatched connector RPC. The connector must enforce its own request/response transport limits. No credentials, connection IDs, secret values or arbitrary provider response are logged.

Call createSyntheticRailwayTransport({invoke}) with the operator-bound dispatcher and pass its returned readers to acquireSyntheticCombinedReadback. This is read-only and does not authorize or perform deployment, mutate a journal or bypass approval. The production path is unchanged. Live combined execution and least-privilege credential scope verification are separate acceptance steps.

Tests: node --test test/synthetic-staging-railway-transport.test.js. Full exact-head CI is required before review. No runtime, materialize chain, CRM/RBAC, database or production configuration changes; MODULE-MAP invariants are unchanged.

The JSON round trip must preserve the connector's returned data under Node's strict deep equality. Non-finite numbers, omitted undefined fields, sparse arrays and other lossy conversions are rejected before evidence interpretation; in particular `staged: NaN` must not become the valid `staged: null` sentinel. This is a data-contract check for a trusted dispatcher, not a sandbox for arbitrary JavaScript callbacks. The original size limit and deadline still apply.

## Credential qualification before live combined execution (REL-02)

The transport's fixed allowlist prevents out-of-scope requests through this
module; it does not reduce the permissions of the underlying connection.
Neither a successful staging read nor an environment-scoped token alone
establishes least privilege.

Use a separately authorized Railway principal with Viewer membership of
the isolated staging project only, or OAuth consent with
`openid project:viewer` and only that project selected. Do not select workspace
scopes, `project:member`, or any production project. See Railway's
[project roles](https://docs.railway.com/projects/project-members) and
[OAuth scopes](https://docs.railway.com/integrations/oauth/scopes-and-user-consent).
A normal [project token](https://docs.railway.com/cli/deploying) supports
deployment actions even when environment-scoped, so it is NOT a read-only
substitute. Viewer access excludes environment variable values; the production
secret-read gate is a distinct capability and must not be inferred from this
staging qualification. No production credential changes are authorized.

Before binding the dispatcher:

1. Independently verify the selected principal, effective Viewer role/consent
   and project selection. Do not expose credentials, token values, or raw
   account identifiers in evidence.
2. With the new connection, verify visibility of the exact staging project
   and its environment, and verify that no other private project is accessible
   (use a separate disposable foreign project for a direct denial test).
   Listing alone is necessary evidence, not sufficient proof of permissions.
   Stop on extra private project access, missing expected scope, transport
   ambiguity, or inability to verify the effective role.
3. Exercise the four exact read operations through that connection against the
   pinned staging canary. Require the existing adapter and combined evidence
   predicates to pass. If Viewer access cannot supply the needed fields, stop
   and review the evidence contract; never silently escalate the credential.
4. Save only redacted role/scope observations, positive read results, explicit
   authorization-denial status, exact candidate SHA and observation time.
   No mutation attempts, production secret reads, deployment or approval.
   Requalify after a credential, role or scope change.

As observed on 2026-12-10, both currently connected Railway identities returned
11 projects each, including both staging and production. Neither qualifies for
the staging-only binding. This is a scope rejection, not a finding about their
ability to write. A new restricted connection and its actual authorization
evidence are still required.
