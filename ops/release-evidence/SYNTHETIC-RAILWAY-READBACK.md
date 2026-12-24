# Synthetic Railway read-only acquisition (Draft #496)

The Railway half of the operator acquisition adapter uses four fixed-target
read operations: describe_environment, describe_service, environment_status
(includeSuccessful=true), and list_deployments (limit=1). The caller must bind
these functions to authenticated, read-only transport scoped to the isolated
synthetic project, not pass user-authored JSON or arbitrary tools. No tokens,
write methods, dispatch, or production target are accepted by the module.
The expected previous deployment ID is a separate operator input, not inferred
from the same readbacks. All four responses must agree; missing evidence,
pending work, foreign sources, unexpected variables/domains, image drift and
unhealthy replicas fail closed. Only field names are used, never variable values.

The returned observation time is the start of the bounded acquisition; the
combined GitHub/Railway adapter must use the oldest observation and recheck
before claiming. A timeout does not cancel the underlying read-only provider
calls. These reads are not atomic and the snapshot ID/image metadata are
provider assertions, not a byte-level image attestation. This module alone
cannot prove token scope, authenticate callbacks, verify the GitHub ZIP,
authorize deployment, or consume a claim. It is not wired to dispatch.

Test: node --test test/synthetic-staging-railway-readback.test.js.
Fixtures reflect the observed connector response shapes; live invocation of
the module still requires the trusted transport binding. Full exact-head CI
and independent review remain mandatory.

## Command override boundary

The synthetic canary readback also allowlists the observed top-level, build
and deploy configuration keys. A pinned image alone does not establish a
harmless workload if a start, pre-deploy or build command can override it.
Unexpected keys or malformed build/deploy objects block the readback; the
existing minimal fixture and observed command-free configuration remain valid.
This is a fixed synthetic-canary schema, not a general Railway configuration
validator or a full image/runtime attestation. No provider settings are
changed and no deployment authority is granted.
