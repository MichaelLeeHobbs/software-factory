# Rules compliance

Check that sessions read each on-demand rule (`~/.claude/swf/on-demand/<rule>.md`) before the step it covers. `rules.md` only names these files under "Read first, when it comes up"; a rule nobody reads is a rule that isn't there.

## 1. Scan

```
node ~/.claude/swf/bin/swf-rules-scan.mjs --hours 168 --out <home>/rules
```

It prints one row per rule over the last 7 days: transcripts and sessions where the rule's moment came up, how many read the file first, late or never, and the newest misses. The full JSON is in `<home>/rules/<date>.json`. A rule's moment is matched from tool calls (a dependency command, a UI file edit, a repo config change, a card moved to its finish state), so treat the rates as a signal, not proof. Main and subagent transcripts are checked separately.

## 2. Judge

- **A rule read first in under 80% of its transcripts, across at least 3 sessions:** the trigger line isn't working. Look at two or three of its misses in the JSON: did the agent skip the read, or did the scan match something that isn't the rule's moment? Propose one fix:
  - reword the trigger line in `rules.md` so it names the moment the agent recognises;
  - move the rule into the core if it fires that often and the core's size cap allows it, or else say which core line should move out to make room;
  - narrow the scan's matcher in `bin/swf-rules-scan.mjs` if it was a false match.
- **Read late:** the agent found the file after acting. Same fix as a miss, usually a trigger worded too late ("after" where it should be "before").
- **Fewer than 3 sessions for a rule over 7 days:** too few to judge; say so.

Don't edit `rules.md` or the scan from here; proposals go to the human.

## Interactive run (the human is here)

Run the scan, show the table and the misses, and walk through the judgment with the human.

## Unattended run (nightly)

Report in at most 6 lines: a headline with each rule's read-first rate (`deps 4/5, ui 0/3, ...`), then a "For the human" line per rule below the bar with its proposed fix in one sentence. "For the human: nothing" when every rule with enough transcripts passes.
