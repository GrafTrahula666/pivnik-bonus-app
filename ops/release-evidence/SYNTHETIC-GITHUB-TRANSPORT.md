# Synthetic GitHub read-only transport (CI-01, Draft #496)

The existing GitHub adapter accepts this transport's getJson and downloadArchive
callbacks. createSyntheticGitHubTransport requires a separately provisioned
repository-scoped read-only token (Contents, Pull requests, Actions and Checks
read access). Token scope cannot be inferred or enforced by this module; the
operator must verify it. No token is stored, logged or read from environment by
the module, and no CLI, deploy, journal, workflow dispatch or Railway mutation
is exposed. All GitHub requests are GET to exact repository/PR/workflow paths.

JSON redirects fail closed. Archive downloads allow at most one HTTP 302 to an
explicit operator-approved exact GitHub Actions storage hostname matching
productionresultssa<digits>.blob.core.windows.net. Default list is empty; if
GitHub uses a different host, fail closed and independently verify the endpoint
before a separate review. Signed URLs are never logged or returned, and no
GitHub token or referrer is sent to storage. Second redirects and partial
responses fail. Streamed JSON/ZIP size limits are 8 MiB / 64 KiB, respectively;
a per-call deadline (default 5 seconds) covers headers, redirect and body,
and honors the adapter's parent abort signal. Native fetch honors cancellation;
a hostile injected transport is outside the trusted boundary. The existing
adapter still validates archive digest, ZIP and all evidence identity.

Six fixture test groups exercise exact paths, substitution, redirect credential
isolation, second-hop rejection, size/status and deadlines. This is GitHub-side
transport only, not a live coordinator invocation, not the Railway transport,
not production gate closure and never deployment authorization. No workflow or
runtime mounting. Rollback: leave the draft unmerged or revert these three
added files after review.
