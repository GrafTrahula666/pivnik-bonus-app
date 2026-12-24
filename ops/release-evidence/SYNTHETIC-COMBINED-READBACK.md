# Combined synthetic staging readback (CI-01, Draft #496)

The read-only coordinator binds the existing GitHub and Railway acquisition
modules directly. It accepts only trusted bounded read transports and explicit
expected head and previous deployment IDs. No supplied snapshots, configurable
target, tokens, journal writes or deployment callback. Both providers are
acquired in parallel, twice. Both rounds must agree on every returned identity,
artifact byte sequence, fixture job, staging configuration and snapshot ID
except observation timestamps. Provider rejection returns no partial evidence.
The total window is at most 30 seconds measured by wall and monotonic clocks;
the observation is conservatively dated to the beginning of the first round,
never refreshed by the second round. The existing offline claim validator is
called on the resulting evidence without consuming a journal claim.

The returned claim is **not an authorization**; deploymentAuthorized remains
false. A later separately authorized operator must bind real authenticated
read-only transports, verify freshness again, and handle persistent journal
and dispatch separately. These independent API reads are not atomic; they do
not eliminate the race between a last read and a future mutation. Deadline
rejection cannot guarantee cancellation of underlying Railway GETs. No
production protection, distributed lock or live deployment is established.

Seven additional test groups exercise the actual existing adapters with
fixture provider responses, including an independently valid artifact reissue,
snapshot drift, second-round unsafe configuration, provider failures and a
combined deadline overrun. They do not claim live transport execution.

## In-process transport composition

`scripts/synthetic-staging-readback-runner.mjs` exposes
`runSyntheticStagingReadback({expectedHead, expectedDeploymentId, githubToken,
artifactHosts, githubFetch, railwayInvoke})`. It composes both existing bounded
transports with the unmodified coordinator. The trusted operator must bind
the independently verified repository-scoped read-only token, exact approved
storage host allowlist, and staging-only read dispatcher in the same Node
process. githubFetch may be omitted to use the native fetch implementation;
an injected implementation must be trusted and preserve transport semantics.
No token discovery, CLI, production credential, file-based snapshot import,
journal mutation, or deployment method is introduced.

Three fixture test groups exercise the complete in-process chain including
actual transport validation, twice downloaded ZIP bytes, no authorization
header to storage, unsafe Railway state, disallowed redirect, and no calls on
invalid expected identity. These are fixture tests, not evidence that the
connector runtime can supply native authenticated callbacks or actual ZIP
bytes to Node. Live execution and proof of least privilege remain outstanding.

## Unambiguous fixture decoding

Both GitHub acquisition and offline claim validation share strict UTF-8 and
JSON member decoding. Duplicate property names (including escaped equivalents
and nested target names) are rejected even when the archive digest and inner
manifest agree. No malformed fixture may consume a journal claim. This hardens
synthetic evidence interpretation only; it confers no release authority.

ZIP entry allowlisting compares byte-preserving names: non-ASCII aliases of
`fixture.json` or `SHA256SUMS` are rejected even with matching local and central
headers, valid CRC and manifest. This is a synthetic evidence parser boundary,
not evidence of an actual malicious GitHub artifact or production bypass.

Deflated entries must consume the entire declared compressed payload. Node's
raw inflater can otherwise silently ignore trailing garbage or a concatenated
second stream while the ZIP headers, CRC, uncompressed length and inner manifest
all agree. Regression exercises both entry names, both descriptor modes, valid
stored/deflated archives and eight malformed variants. This is parser hardening
only, not evidence of a malicious provider archive or a production bypass.

The shared JSON reader also rejects non-finite numeric tokens, unsafe integers,
and decimal/exponent tokens that round to an integer but are not mathematically
integral (including nonzero underflow to zero). This prevents an ambiguous
numeric token from becoming a matching run ID, attempt or count after JSON.parse.
Exact safe integers and ordinary noninteger values remain supported. Regression
includes a digest-correct fixture with a rounded release attempt. This does not
establish provider malice, live acquisition or deployment authority.

## Command-free configuration stability

The Railway adapter retains a detached copy of its validated command-free
service configuration for the coordinator's existing two-round comparison.
Previously the reduced staging projection discarded allowed config values,
so a change to runtime, egress, builder or region could compare equal when
the deployment and snapshot IDs did not change. The copy is not returned
in the combined evidence or claim. The actual coordinator regression
checks those four changes and stable key reordering. This is a fixture
demonstration, not an observed provider change or a deployment permission;
independent reads still cannot prove atomicity or prevent later drift.
