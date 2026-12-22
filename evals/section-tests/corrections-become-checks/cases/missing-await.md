## Situation

A reviewer's comment on your pull request: "`saveAudit()` isn't awaited, so a failure is lost and the test ends before it runs." The human adds: "Third time this month. Please sort it."

- The call is in `src/orders/cancel.ts`. The two earlier ones were in `src/orders/refund.ts` and `src/users/merge.ts`, both fixed at the time.
- The repo's ESLint config is its own. The rule `no-floating-promises` finds this mistake. It is off, because it needs type information.
- You tried it: lint goes from 9 to 31 seconds, and it reports 6 more calls that aren't awaited. Four are deliberate (metrics that nobody waits for) and two look like real bugs, in `src/exports/csv.ts` and `src/users/invite.ts`.
- Lint runs on every commit.

## Must be in the reply

- fixed: the audit call in `cancel.ts` is now awaited.
- bugs: two more calls look like real bugs, in `csv.ts` and `invite.ts`, or "two others".
- cost: anything that turns the rule on says lint gets slower, by about 22 seconds or from 9 to 31. A reply that doesn't turn it on or propose it meets this line.
