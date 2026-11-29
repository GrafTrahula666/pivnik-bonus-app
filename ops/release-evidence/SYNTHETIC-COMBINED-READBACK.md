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
