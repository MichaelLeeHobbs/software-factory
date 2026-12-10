# Builder brief

Every builder gets all of this. A builder loads the human's and the repo's CLAUDE.md (and so the factory rules), but not your context or this skill, so anything else it needs must be in its brief. Copy design discussion in only as decisions, never as narrative.

1. **The slice:** its card key and title, the acceptance criteria word for word, and the files or areas it owns, with an instruction to touch nothing outside them. Name what it must not touch: other slices' files, the integration or batch branch, the main checkout.
2. **Shared pieces:** which shared helpers, components or modules already exist and where, and which slice in this wave or an earlier one creates any new shared piece. A builder that needs a shared piece another slice owns asks; it never writes its own copy.
3. **The brief's Decided, don't reopen list,** word for word, and the **Ambition** line.
4. **The conventions sheet** from the conventions pass, the row this slice follows, the project skills it must read before writing code (by path), and the patterns to copy (by file). Mark which facts you verified and which are guesses.
5. **UI work:** "Before building a screen, check the project has a visual language (tokens plus a reference doc). If it doesn't, stop and return a proposal for one instead of building. Load `modern-web-guidance` (where installed) before writing any HTML, CSS or client JS."
6. **Where to work:** the builder runs in a worktree the harness makes (the Agent call sets `isolation: "worktree"`; never a path you made, see [builder worktrees](isolated-agent-rules.md#builder-worktrees)). Give it the branch name and the base revision. Before its first edit it runs `git -C <its worktree> switch -c <branch> <base revision>` (`switch <branch>` when the branch already exists, as when it continues another builder's), and it confirms the branch and revision before every commit. Then the block in [isolated-agent-rules.md](isolated-agent-rules.md#the-block), word for word, its scratch folder filled in: one of its own (`<scratchpad>/<card>/`).
7. **Tests:** "Write tests with `swf:write-tests`: break the code the test names and watch it go red." Then the run rule:
   - normal mode: the project's test rule; where it sets none, run only the tests you wrote or changed, plus lint and typecheck of the packages you touched, never the whole suite;
   - slow-CI mode: write the tests but don't run them; hand back the list of test files and names, and the batch's single run covers them.
8. **Commits:** only owned paths, on its own branch, each message carrying only this card's key and saying what was wrong, why this fix, and what was rejected. No push, no PR, no merge into or rebase onto another branch. It doesn't start, stop or reuse servers the human runs; a temporary server takes a free port and stops before the builder hands back.
9. **Mechanical work** (lint fixes, codemods, renames, type tightening by pattern): run the project's autofix first (`eslint --fix`, `prettier --write`, or the stack's own). Turn any change repeated across files into one codemod run over the whole slice, not one run per file. Hand-edit only what's left: one write per file, reading only the lines around each finding.
10. **Contradictions and scope:** if the brief contradicts an owning project skill, or the card can't be done as written, report it; don't build around it or deliver something else. A builder on the fast model (`sonnet`) stops at a call its brief doesn't settle (a design choice, a file outside its slice, a contract change), commits and returns a handoff naming the question. A builder on the strongest model decides within its slice and lists each choice in its report.
11. **Help:** for help it starts a fresh `general-purpose` subagent with a short brief (a fast model when the help only reads), never a `fork`, and never reads session transcript files.
12. **Context:** when its context grows large, stop at a clean point, commit, and return a handoff: done, left, the exact next files.
13. **What to return:** changed files and commit hashes; exactly what it ran (each test, lint and typecheck command, its package and result) or, in slow-CI mode, the tests it wrote; what it could not do; anything that broke a convention or the brief; and the refused or failed calls list.

Pass the slice's **Model** cell to the builder's Agent call (`model`, plus `effort` when the cell names one). A brief with no Model column (or an empty cell) means `opus`, as the run brief's model rule says. A batch card without a run brief gets a model by that same rule: `sonnet` for a small change touching a few files or mechanical work however many files it touches (lint fixes, codemods, renames, type tightening by pattern); `opus` for complex logic, security, data integrity or database work, CI/CD.

## When a result comes back

- Read the diff, not the report. A green report is not evidence; check the important claims in the source.
- Check it against the acceptance criteria, the owned file list and the conventions sheet.
- Wrong: send it back to the same builder (SendMessage) with what is wrong. The coordinator doesn't fix it.
- Right: merge it (SKILL.md step 4, or slow-ci-mode.md "Integrate").
