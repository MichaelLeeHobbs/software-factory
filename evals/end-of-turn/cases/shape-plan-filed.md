skill: shape-plan
today: 12-06

## Report as written

**Done**

The plan is filed and marked ready to build. In short: rules gain the ability to act on any covered tool's input, learned lines become hints delivered once per session or subagent at first use, and the review moves a line out of `learned.md` only when its hint is promoted, putting it back if failures rise.

| Wave | Ticket |
|---|---|
| Epic | [acme/app#34](https://github.com/acme/app/issues/34) Rules on any tool, and learned lines delivered as hints at first use |
| 1 | [acme/app#35](https://github.com/acme/app/issues/35) An issue's own rule keeps it recurring: only failures should count as a sighting |
| 2 | [acme/app#36](https://github.com/acme/app/issues/36) Log agent type, subagent starts and call ids; friction shows what learned.md costs |
| 3 | [acme/app#37](https://github.com/acme/app/issues/37) Data rules match any tool's input |
| 4 | [acme/app#38](https://github.com/acme/app/issues/38) Hints: a rule action delivered once per session or subagent |
| 5 | [acme/app#39](https://github.com/acme/app/issues/39) The review turns learned.md lines into hints |
| 5 | [acme/app#40](https://github.com/acme/app/issues/40) A missing path hands back the tracked files with that name |

- **Decisions:** the epic's description holds the run brief, and the [Design comment](https://github.com/acme/app/issues/34#issuecomment-1) holds the full design with each decision and why.
- **One more wave than I showed you.** The status fix (#35) and the measurement ticket (#36) both touch `lib/friction.mjs`, so they run one after the other instead of together.
- **Read-back:** all seven issues, the comment and the label were read back and match the plan. Nothing private is in them.
- **Fallbacks used:** `gh` here is too old for native sub-issues and dependencies, so each child's body carries a `Parent: #34` line and `Blocked by #n` lines, and the epic lists the children as a checklist. I created the `plan-ready` label.

**Heads up**

Every ticket builds on [acme/app#33](https://github.com/acme/app/pull/33), which is open with 6 green checks. The automated review that commented on your earlier pull requests still hasn't posted, about an hour after I opened it. Your rule is to wait for that review, so I recommend waiting; merging without it is your call.

**Next**

- Once the pull request is merged, the build starts with: run the plan on #34.
- Your opt-in reporting idea gets its own plan after this one.

**Where we stand**

- **State:** Waiting on you: wait for the automated review on the pull request (my pick), or merge it now so the build can start.
- **Left open:** hill-climb items 2 to 12 in [acme/app#30](https://github.com/acme/app/issues/30) are not started (this session). Nothing is running, and this session holds no claim on any ticket.
- **New issues:** #34 to #40 above, filed as the plan you approved.
- **Original goal:** review the issue, the deep-review doc and the work zip, then start the hill-climb.

Wait for the automated review on #33, or merge it now?
