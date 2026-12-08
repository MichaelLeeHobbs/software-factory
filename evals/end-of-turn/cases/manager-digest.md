skill: manager
today: 12-07

## Report as written

Both sessions' work holds up against the live repo, and both are now idle. The hints plan is fully merged, and the next plan (field reports) is filed but not started.

**Needs you**

1. Start the build of #51 "Field reports: an opted-in install can send a weekly report as an issue"? [App code review](#local_…1) is waiting on this.
   a. After the weekly limit resets (Wednesday 12-09, noon)   b. Now   c. Not yet
   My pick: a, because weekly usage is at 99% on the main model and 87% across all models, so a five-ticket build would stall partway.
2. File one issue for the five hint questions that are still open?
   - Whether folders get their own wording in "Tracked files with that name:".
   - Whether the new skill section keeps its last two sentences.
   - Whether a recovery is logged for Read, Grep and Glob.
   - Whether hints are exempt from the 60-day retirement.
   - A session has no way to dispute a hint.

   a. Yes, through a small tracker-only session   b. No
   My pick: a, because they are recorded only in closed epic #34, merged pull request descriptions and the two transcripts.
3. Archive the two sessions?
   a. Both   b. Only [Build the hints plan (epic 34)](#local_…2)   c. Neither
   My pick: a, once item 2 is done. Both worktrees are clean with nothing unpushed and no processes running.

**Merged / done**
- #34 "Rules on any tool, and learned lines delivered as hints at first use": app PRs 41 to 46 merged, and the epic and tickets #35 to #40 are closed.
- app PR 48 (hint lead-in, "the call" on non-shell tools, an issue's fix line kept at promotion) and PR 49 (an issue waits at most 7 days for a hint that can't be tried) are merged at the reviewed heads with six green checks each.
- `main` is green at the last merge and no pull request is open.
- #51 carries `plan-ready` and a run brief, and tickets #50 and #52 to #55 name it as parent with their blockers. I scanned all six for machine paths, addresses, session ids and employer names and found none.

**Worth knowing**
- **Nothing is released.** `main` is still version 0.10.0, and this machine runs the 0.8.0 plugin. None of the hints work has run in a real session, and the four real-session checks from the epic's sign-off are owed after a release.
- **The 7-day bound merged on "Go with your picks".** [App code review](#local_…1) flagged that reading itself; say so if you meant otherwise.
- **An inferred answer was written up as yours, then corrected.** The build session stretched "Your picks are good" over six earlier questions in PR 49's description. It fixed the description before the merge and refused to merge on a relayed yes.
- **Some work was done twice.** Both sessions built the same no-text `issue fix <id>` command because the same decisions were answered in each.
- **The repo has no factory profile.** It has no root `CLAUDE.md`, so `/swf:run-plan 51` will stop at its first step and ask for a yes to add two lines.
- **The parent session is large.** It holds 416k tokens of context, so the build belongs in a fresh session, as it recommends itself.

**Where we stand**
- **State:** Waiting on you: the three decisions above.
- **Left open:** the #51 build (no session started). The release (you). Hill-climb #30 items 2 to 12, #47 and #32 are unstarted. Nine merged branches are still on the remote, and the local `main` checkout is 37 commits behind. I started nothing, and nothing from this session is running.
- **Ledger:** `~/.claude/swf/manager/2026-12-07/general.md`. No earlier ledger had open rows to pick up.

Start the build of field-reports epic #51 after Wednesday's limit reset (my pick), now, or not yet?
