# Synthetic staging claim (Draft #496)

This offline module is a new, non-deploying component of the operator-side
synthetic dispatch boundary. It consumes only a locally validated evidence
snapshot for the one isolated nginx fixture. It does not authenticate the
snapshot, fetch GitHub/Railway data, verify the physical ZIP, grant approval,
hold a Railway token, or call any mutation. A trusted adapter must perform
those independent live checks immediately before using the module.

A private persistent local journal (0700, owned by the operator, no symlink,
trusted ancestors) is required. Exclusive creation keyed by repository, PR,
service and exact head SHA rejects same-head replay even across reissued
artifacts and run attempts. Receipt and parent-directory fsync are required
before success is returned. A failed or ambiguous write burns the key;
never remove a claim or automatically retry. This is not a distributed lock,
cross-head serialization, or a guarantee against journal deletion/restore.
Do not place it in an ephemeral CI runner or use it for production.

The prior live rehearsal and this new module are distinct evidence.
Run node --test test/synthetic-staging-claim.test.js and the full release gate.
Integration with a trusted live adapter and independent review remain TODO.
