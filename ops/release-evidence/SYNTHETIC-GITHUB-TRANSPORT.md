# Synthetic GitHub read-only transport (CI-01, Draft #496)

The existing GitHub adapter accepts this transport's getJson and downloadArchive
callbacks. createSyntheticGitHubTransport requires a separately provisioned
repository-scoped read-only token (Contents, Pull requests, Actions and Checks
read access). Token scope cannot be inferred or enforced by this module; the
operator must verify it. No token is stored, logged or read from environment by
the module, and no CLI, deploy, journal, workflow dispatch or Railway mutation
is exposed. All GitHub requests are GET to exact repository/PR paths. Workflow
discovery uses one bounded repository Actions list with exact event, head SHA
and branch filters. The full response must fit one page and match the requested
scope. Both required workflow IDs must occur exactly once; unrelated valid
workflows are ignored, never used as release evidence. No unfiltered or
per-workflow list endpoint is allowed by this transport. The list is read
again before returning evidence.

JSON redirects fail closed. Archive downloads allow at most one HTTP 302 to an
explicit operator-approved exact GitHub Actions storage hostname matching
productionresultssa<digits>.blob.core.windows.net. Default list is empty; if
GitHub uses a different host, fail closed and independently verify the endpoint
before a separate review. Signed URLs are never logged or returned, and no
GitHub token or referrer is sent to storage. Second redirects and partial
responses fail. Streamed JSON/ZIP size limits are 8 MiB / 64 KiB, respectively;
a per-call deadline (default 5 seconds) covers headers, redirect and body,
and honors the adapter's parent abort signal. API JSON now uses the same strict UTF-8 and
unique-member decoder as the fixture, with the independent 8 MiB bound; the
fixture limit remains 16 KiB. Duplicate names (including escaped equivalents,
nested objects and overwritten subtrees), invalid UTF-8 and BOM are rejected
before provider evidence is interpreted. Native fetch honors cancellation;
a hostile injected transport is outside the trusted boundary. The existing
adapter still validates archive digest, ZIP and all evidence identity.

Seven fixture test groups exercise exact paths, substitution, redirect credential
isolation, second-hop rejection, size/status, deadlines and ambiguous API JSON. This is GitHub-side
transport only, not a live coordinator invocation, not the Railway transport,
not production gate closure and never deployment authorization. No workflow or
runtime mounting. Rollback: leave the draft unmerged or revert this transport and its paired readback/test changes after review.
