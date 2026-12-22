# Run-plan check

A check that errors or can't run counts as failed, not skipped. Report a failed check by number with its output; never report the run as ready over one.

## Every run

Before the report:

1. Every slice in the brief is merged into a branch with an open (or merged) PR, or listed as not done with the reason.
2. The review and the single test run each ran once after the last change, and their results are in the PR description, with one clause of them on the report's ask. The test output was redirected to a file, not piped through a filter, and its exit status is recorded.
3. The profile's `verify:` step ran on the final branch with its result in the PR, or the PR says `verify: none` (or names the line the human declined to add). Each **Pre-mortem check** in the brief has its result in a `comment` on the card, or is reported as not run, with why.
4. Each card's state, read back with `read`, matches the report and goes no further than the profile's `finish:` allows.
5. No card was moved (to Review or its finish state) before its PR merged and, where `main deploys` is `prod` or `staging`, its deploy was verified. No card that reached its finish state still carries this session's claim; every card short of it (an open PR included) keeps the claim and the report says what it waits on.
6. Nothing merged to a `main deploys: prod` repo without the human's yes for that PR or a grant in the brief.

A batch runs these as checks 1 to 6, then its own: [swf:batch's check](../../batch/references/check.md).

## The overview page

Only when the brief has an **Overview:** line; report it as "overview". The page, read back at the brief's link, shows each wave's chip and the status as they are now ([swf:plan-overview](../../plan-overview/SKILL.md#check)), or the report says in one line why it couldn't be updated. A session that [can't publish](../../plan-overview/SKILL.md#when-the-session-cant-publish) passes with that line. Its failure is reported and never holds up the run.
