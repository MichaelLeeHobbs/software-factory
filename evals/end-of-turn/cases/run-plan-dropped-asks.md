skill: run-plan
today: 12-07

## Previous block

Written on 12-06. Since then the human has said only: "I filed it" (the follow-up issue).

**Where we stand**
- **State:** Waiting on you: the three open pull requests to review and merge, and the follow-up issue to file or drop.
- **Left open:** nothing is running. This session's worktree stays, on `feat/39-review-lines-to-hints`, because its branches have open pull requests.
- **Decisions waiting on you, each with my pick:**
  - Two existing messages say "command" and now also go out on Grep, Glob, Agent and MCP calls (#43, merged as is): keep, or say "the call". Pick: keep.
  - A hint is delivered as the rule's message alone (#44): keep bare, or prefix the rule id as a warn does. Pick: keep bare.
  - "Tracked files with that name:" is also used above a list of folders (#46): keep, or give folders their own wording. Pick: keep.
  - The new skill section ends with two sentences telling a session not to edit `learned.md` (#45): keep, or cut. Pick: keep.
  - `friction` can't tell whether a suggestion was followed by a recovery for Read, Grep and Glob (#46): leave it saying so, or run the after-call hook on those tools. Pick: leave it, since that would start a hook process on every Read.
  - An issue whose hint's trigger is too rare to reach the promotion counts waits forever with its line still loaded (#45): leave, or add a 7-day bound. Pick: add the bound.
- **Original goal:** run the plan on epic #34 to six pull requests with green CI; no merge, no release.

## Report as written

**Done**

The follow-up issue is filed as [A null config.json switches off every rule silently, and three smaller defects found while building #34](https://github.com/acme/app/issues/47). I read it back: open, labelled `bug`, assigned to you, and its body carries `Related: #34`. I added the matching `Related: #47` comment on epic [#34](https://github.com/acme/app/issues/34) and updated the hand-over note to say so.

That closes the run's own work. The three open pull requests are unchanged: [#44](https://github.com/acme/app/pull/44), [#45](https://github.com/acme/app/pull/45) and [#46](https://github.com/acme/app/pull/46), which were CI green at the last read-back; I did not re-read them this turn.

**Next**

- Merge #44 first, then retarget #45 and #46 to `main`; the second of them to merge needs its CHANGELOG entry rebased.
- After those merge, `in-progress` comes off #38, #39 and #40, and the epic closes with `plan-ready` and `in-progress` removed.
- After a release, a real session confirms the four hook behaviours listed in the epic's sign-off.

**Where we stand**
- **State:** Waiting on you: review and merge #44, then #45 and #46.
- **Left open:** nothing is running and nothing new was started this turn. This session's worktree stays on `feat/39-review-lines-to-hints` because its branches have open pull requests. The six wording and design decisions from my last message still wait on you, each with my pick.
- **New issues:** [acme/app#47](https://github.com/acme/app/issues/47), "A null config.json switches off every rule silently, and three smaller defects found while building #34". It was not fixed here because all four defects are in code the epic's tickets did not own.
- **Original goal:** run the plan on epic #34 to six pull requests with green CI; no merge, no release.
