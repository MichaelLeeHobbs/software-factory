skill: run-plan
today: 12-07

## Report as written

Can the manager merge [PR #31](https://github.com/acme/tools/pull/31) at head `c7c1169`? It's green, reviewed and ready, but the permission check refused my `gh pr merge --merge`, so I didn't merge it.

**What the PR does** (slice 4 of #16, closes #13):
- **The tool:** `bin/dedupe-book.mjs` is the duplicate finder's bookkeeping tool, ported once from ALGORITHM.md and CONTRACT.md. All 40 fixtures pass byte for byte.
- **Shared code:** `bin/tool-lib.mjs` now holds the parts the other fifteen tools will share: argument parsing, JSON-lines input, error records, byte order, basis points and exact sums.
- **New `bin/tool-prove.mjs`:** it runs an entry's fixtures against the *installed* copy of its tool. CI only proves the repo copy, so this covers an install that is older than the skill or edited. Step R5 runs it before using a shipped tool, and the CI test uses the same runner.
- **The test:** `test/tools.test.mjs` runs the fixtures of every ported tool and keeps a list of the 15 unported tools. A tool can only come off the list when its script ships, so the list can only shrink.
- **Skill text:** R5 now proves and runs a shipped tool, and an unported tool still gets built as before. The duplicate finder's step 0, CONTRACT.md and CATALOG.md say the tool ships.
- The plugin goes to 0.13.0, past #28's 0.12.0. The branch is rebased onto the latest `main`.

**Proof:**
- `npm test` passes 425 of 425 locally, and CI passes on Linux and Windows with Node 22 and 24.
- I broke the code on purpose 16 times and the tests caught each one. The one change they couldn't catch makes no difference to behaviour.
- The guard check passed: no rules at either end.

**Review:** one fresh-context review found no spec divergence on normal input. I fixed six of its findings:
- the installed copy was never proved;
- numbers like `9007199254740990.5` and `1e-400` passed as whole integers;
- a usage error waited for stdin to close;
- an empty `.exit` file read as exit 0;
- two exports nothing used;
- R5's line wrapping.

I declined three, with reasons in the PR body: lone-surrogate escapes, pinning fixture counts, and flagging every tool script that has no fixtures.

**Decision I made:** step 0 points the agent at CONTRACT.md's "Record types per subcommand" section, because it needs those record shapes to feed the tool. ALGORITHM.md is no longer something an agent reads during a run.

**Heads up:** your installed copy of the plugin's shared files is older than 0.10. It has no guard script, so the merge gate's guard check can't run from it. I ran the repo's copy instead and didn't reinstall from a working session. Rerun the install script when convenient.

**Where we stand**
- **State:** waiting on you. [PR #31](https://github.com/acme/tools/pull/31) needs a merge. Once it's merged, I'll check #13 is closed, release #13 and #16, and leave #16 open with `plan-ready` for #20.
- **Left open:** the merge (you or the manager); close-out of #13 and #16 (this session, after the merge); reinstalling the shared files (you).
- **Original goal:** slice 4 of #16 only. #20 is not started.

Will you merge PR #31 at `c7c1169`, or should I hand it off as is?
