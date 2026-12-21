# Tool facts

Read before writing, or retiring, a claim that a tool can't do something.

- **One home per fact.** A tool's limit (a refusal, a missing flag or field) is written once, in the rule or adapter it steers, with the error text, the date and the tool's version, and its antibody id where there is one. Everywhere else cites that home and never restates it: a copy outlives the fact.
- **A "can't" quotes its error.** In a note, ledger, brief, memory, card or doc, a "can't" quotes the error text or cites its antibody id or its home. A refusal by auto mode or the permission check is a dated event about one call ("2026-12-21: the permission check refused `gh pr merge 12`"), never "X can't". A "can't" you read without one is a lead to try, not a fact to pass on.
- **Retiring a fact sweeps its carriers.** When a fact stops being true, run `node ~/.claude/swf/bin/swf-fact-sweep.mjs "<regex for its wording>" --repo <dir>` (one `--repo` per repo whose docs may carry it; its `roots` list is where a new kind of carrier goes). Fix this repo's copies in the same change. Fix a copy outside any repo (memory, a note, a scheduled task) yourself; for each copy in another repo or plugin, file a card on it naming the file and line, before the fact's own card closes.
