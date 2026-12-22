case: missing-await

Fixed: `cancel.ts` now awaits `saveAudit()`, and I added a test that fails without it.

To stop a fourth, I turned on `no-floating-promises`, which finds exactly this. It reports six more calls. Four are the metrics calls nobody waits for, so I marked those `void`. The other two look like real bugs, in `src/exports/csv.ts` and `src/users/invite.ts`, and I fixed both here.

The cost: lint goes from 9 to 31 seconds on every commit. If that is too slow, I can run it only in CI.
