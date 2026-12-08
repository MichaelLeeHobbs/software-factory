skill: open-card
today: 12-08

## Report as written

I opened shared-config PR #25 and filed **CARD-1** and **CARD-2**. For swf, issue #40 already held the same proposal, so I added it there as a comment instead of filing a duplicate.

**1. shared-config PR #25**
- The preset now enables `vitest/require-to-throw-message` at error, and the startup check refuses a plugin that lacks the rule. Version 1.6.28 has it.
- New tests cover it: bare `toThrow()` and `toThrowError()` are reported; a message, an error class and `.not.toThrow()` pass. The README explains the fix.
- `pnpm verify` passes, and a fresh-context review found no bugs; I applied its two suggestions to tighten the tests.
- CI was still running when I last checked. There's no version bump: that comes in a separate release PR.

**2. The lint message.** The brief asked for a message naming the expected error. The PR keeps the plugin's own message. A custom message would mean registering the rule under a different id, because each consumer passes in its own copy of the plugin. One consumer would then report every site twice. I'd keep the plugin's message.

**3. Cards.** I counted with the rule itself, and the numbers differ a lot from the brief's:
- **CARD-1**, "Adopt the Vitest lint plugin and name the expected error in every toThrow()":
  - 183 sites: 90 in vitest tests and 93 in `infra/` jest tests, which the preset's test globs also cover.
  - Turning the plugin on also brings about 256 findings from the two other vitest rules. The repo's lint baseline can only shrink, so the card baselines those under the repo's commit trailer rather than fixing them.
  - CARD-3 touches the same `infra/` test files.
- **CARD-2**, "Name the expected error in every toThrow() in the worker package": 73 sites.
- Both are in Backlog, assigned, labelled `plan-ready`, unclaimed, and linked to each other.

**4. swf, comment on #40.** It has the proposed line, a failing example and a passing one. #40's open question still stands: does mutation testing already catch these cases?

**Where we stand**
- **State:** PR #25 is open with CI running; I need the human's call on the message, then their yes to merge.
- **Left open:** You: keep the upstream message or build a custom one (my pick: keep upstream). You: yes to merge PR #25 once CI is green.

Keep the upstream lint message, or build a custom one?
