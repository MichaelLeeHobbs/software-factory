skill: upkeep
today: 12-08

## Previous block

Written on 12-07, when each of its decisions was first asked. The human has not answered any of them.

The block kept only short names. The messages that first asked them put these questions:

- The guardrails tools: add the lint, dead-code and copy-detection gates the guardrails entry proposes (three dev dependencies and a CI step), or leave the repo as it is? Pick: add them, so the next cleanup has less to find.
- The optimize-comments and optimize-docs patches: open PRs for the two patches, or drop them? Pick: open them; both only delete text that restates the code.
- The release: cut a release once the upkeep PRs merge, or wait for the next feature? Pick: wait, because nothing in them changes behaviour.
- `SECURITY.md` reporting: private vulnerability reporting is off for the repo, but `SECURITY.md` sends reporters there. Turn it on in the repo settings, or change the file? Pick: turn it on, so the file stays true.
- The Proposed SRS rows: accept the six rows the contract-drift run drafted, or reject them? Pick: accept; each restates behaviour the code already has.
- #223 (the workspace file pins a hoisting setting nobody can explain): remove the pin now, or with the next dependency bump? Pick: with the bump, so one test run covers both.
- The designer's 2 test deletions: open a PR deleting the two duplicate designer tests, or keep them? Pick: open it; a named kept test covers each.
- The #353 colour (error text fails contrast on the dark theme): lighten the text to `#e57373`, or change the background behind it? Pick: `#e57373`, which changes one token.
- The duplicate renderer, kit and demo-server tests: delete the three tests the run judged duplicates, or keep them? Pick: keep; each runs under a different package's setup, which the proof can't see through.
- UI library spacing: allow half units of the library's spacing scale in the type-rhythm check, or round every value to whole units? Pick: half units, which the library's own components use.
- The kit as a theme-parity unit: check the kit's themes on their own, or only through the app that uses it? Pick: not on its own (not applicable); the kit ships no theme.
- Static-only find-dead-code: run it without the runtime trace, or skip the entry? Pick: skip it (no); static-only flags every plugin entry point as dead.

**Where we stand**
- **State:** in progress. The last test-purge run (`packages/core`) is running; then the batch review.
- **Left open:**
  - 51 upkeep PRs are open, none merged.
  - Your decisions:
    - the designer's 2 test deletions (my pick: open the PR);
    - the guardrails tools;
    - the optimize-comments and optimize-docs patches;
    - the release;
    - `SECURITY.md` reporting;
    - the Proposed SRS rows;
    - #223;
    - the #353 colour (`#e57373`, my pick);
    - the duplicate renderer, kit and demo-server tests (keep, my pick);
    - UI library spacing (half units, my pick);
    - the kit as a theme-parity unit (not applicable, my pick);
    - static-only find-dead-code (I'd say no).
- **Original goal:** keep running upkeep entries until weekly usage reaches at least 50%.

## Report as written

test-purge on `packages/core` passed and proposes deleting 7 duplicate tests:
- **Where:** 48 lines across 5 files: 3 in `tree`, and 1 each in validation, rows, context and schema.
- **Proof:** for each deleted test, every code change the run made that turned it red also turned a named kept test red.
- **After:** core's suite drops from 1,202 to 1,195 tests and stays green. Typecheck, eslint and prettier are clean on the changed files.

It leaves you three decisions:
1. **What counts as a test added with a bug fix?** The run applied the broad reading: any test whose original commit message mentions a fix. Most of core's commits are review-and-fix rounds, so that protected 53 of the 64 duplicates it nominated. The narrower reading would protect only tests tied to a specific fix. My pick: the narrower one, read per test.
2. **How far should the duplicate check go?** The entry doesn't define which code changes count as proof. The run proposes the skill set a default.
3. **One schema test** carries a "Legal: …" comment. If you count that as a contract guard, its deletion should drop out of the patch.

All seven test-purge runs are now done. A fresh reviewer is checking them as one batch:
- the two deletion patches, core and the designer;
- whether core's broad bug-fix reading matches the entry's rule;
- the two demo-server findings, before I file them;
- whether a proposal-mode run should write a ledger record at all.

After that, each run gets its record PR, and the marathon is done.

**Where we stand**
- **State:** in progress. The test-purge batch review is running in the background. After it come the seven record PRs and the demo-server issue and comment.
- **Left open:**
  - 51 upkeep PRs are open, none merged.
  - Your decisions:
    - the test deletions: core's 7 and the designer's 2 (my pick: open both PRs);
    - the bug-fix reading (narrow, my pick);
    - the guardrails tools;
    - the optimize-comments and optimize-docs patches;
    - the release;
    - `SECURITY.md` reporting;
    - the Proposed SRS rows;
    - #223;
    - the #353 colour (`#e57373`, my pick);
    - the duplicate renderer, kit and demo-server tests (keep, my pick);
    - UI library spacing (half units, my pick);
    - the kit as a theme-parity unit (not applicable, my pick);
    - static-only find-dead-code (I'd say no).
- **Original goal:** keep running upkeep entries until weekly usage reaches at least 50%. It was 19% at the last check, and the runs worth doing run out around 25%.
