**Done:**
- [shared-config PR #25](https://tracker.example/shared-config/25) is open: the lint preset now reports a `toThrow()` that doesn't name the error it expects. Verify and review are clean; CI was still running at my last check.
- **Departs from the brief:** the PR keeps the plugin's own lint message instead of one that names the expected error.
- **Unasked:** CARD-1 is now blocked by CARD-3, since both edit the same `infra/` test files.
- swf #40 already held the same proposal, so mine is a [comment there](https://tracker.example/swf/40#comment), not a second issue.

**New cards:**
- [CARD-1 Adopt the Vitest lint plugin and name the expected error in every toThrow()](https://tracker.example/CARD-1)
- [CARD-2 Name the expected error in every toThrow() in the worker package](https://tracker.example/CARD-2)

**Where we stand**
- **Safe to archive:** No, PR #25 isn't merged.
- **State:** waiting on your answers.
- **Left open:** swf's maintainers: whether mutation testing already catches these cases, on #40.

**Waiting on you**
1. Keep the plugin's lint message, or write a custom one?
   - Keep: PR #25 stays as it is.
   - Custom: I give the rule an id of its own, and one consumer then reports every site twice.
   - My pick: keep, because nobody gains from the double reports.
2. Merge PR #25 when CI is green?
   - Yes: I merge it on a pass, and fix it first on a failure.
   - No: it stays open, and the two cards have no rule to build on.
   - My pick: yes, because verify and review are clean.
