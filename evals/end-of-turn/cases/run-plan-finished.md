skill: run-plan
today: 12-07

## Report as written

Slice #20 is merged: [PR #33](https://github.com/acme/tools/pull/33) at `e27f5e5`, plugin 0.14.0. #20 is closed as completed, and the claims on #20 and #16 are released. #16 still carries plan-ready and in-progress, as designed. #21 is not started. Merged, not deployed: installed copies get it on the next plugin update.

**What was built:**
- **`bin/model-call.mjs`**, now the only script that starts the model CLI:
  - `check` is the preflight. It finds the CLI, reads four fields of the sign-in status, then sends one probe call. Each failure stops with its own exit code and one line saying how to fix it.
  - `run` sends the prompts four at a time, needs a token cap, resumes by skipping answered ids, and logs each call's token use.
  - A test checks that no other script starts the CLI.
- **`bin/inventory.mjs`** lists a package's functions using the target repo's own TypeScript. Its output feeds straight into the duplicate finder.
- **`contentHash`** in `bin/tool-lib.mjs`. Its definition is in `ROWS.md`.
- One test-only `typescript@6.0.3` dev dependency, and `npm ci` in CI.

**Proof:** the full suite passed, 484 of 484. All four CI jobs passed (Linux and Windows, Node 22 and 24). I ran the preflight for real on this machine, so it isn't left to the owner:
- Signed in, it printed `ready`. The probe cost 1,208 weighted tokens, and the usage log holds no account details.
- Signed out (an empty config folder), it printed `needs setup: not signed in.` and exited 11.

One part is left to live use. A usage-limit error can't be triggered on demand, so that test fixture is built from text inside the installed CLI and marked as such. The first real limit error replaces it.

**Decisions** (recorded on #20 and in #16's "Changes during the run"):
- TypeScript 7 no longer offers the API the inventory reads code through. So the supported range is 5.x and 6.x, and a repo on 7.x is reported as `degraded: parser`. Supporting 7.x is filed as #32.
- One fresh-context review found 15 problems. The two that mattered: the organisation name could appear in an error line, and other scripts could reach the CLI without the preflight. All 15 are fixed, with tests.

**For #21:**
- `CATALOG.md` still says the skill always records `degraded` as `false`; it needs to take `parser` from the inventory.
- Step 1 of `duplicate-finder.md` still has the session drive the parser itself.
- `npm test` now needs `npm ci` first.

**Where we stand**
- **State:** done, safe to archive. The PR is merged, #20 is closed, the claims are released, the worktree is clean and nothing is running.
- **Left open:** #21 is for the manager to start in a fresh session. #32 (TypeScript 7) is a follow-up issue. The real usage-limit capture waits on live use.
- **New cards:** #32, Inventory cannot read repos on TypeScript 7. Supporting it would mean driving the new compiler's `unstable` API, which is outside this slice.
