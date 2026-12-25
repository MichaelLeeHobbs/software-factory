# test-purge

**Pick it for** "purge the tests", "delete the useless tests", "the suite is bloated", "which tests can
go", "cut the low-value tests". **Not for** measuring slow, flaky or weak tests
([test-garden](test-garden.md), which never deletes), writing a test (`swf:write-tests`), or one test.

Deletes tests that cost run time and reading time but wouldn't catch a real break, and delivers them as
one PR. Every deletion names its category and the proof that nothing is lost. Follow the
[run protocol](../../SKILL.md#run-protocol-every-entry) R2, R3, R4, R6, R8, R9's "a condition that could not be
checked counts as holding", R11 and R12; it plants no canaries and builds no tool. Unlike other entries it commits:
one branch, edited only by R1's branch agent, one PR, opened with the verbs and merged only with the
go-ahead swf:verbs "Merging" requires. The user's checkout is never touched.

## Low-signal categories

A test is a candidate only when it fits one of these:

| Category | Looks like | Proof it can go |
|---|---|---|
| tautology | asserts a value it just set, a constant against itself, or a mock's own return value | it asserts nothing derived from the code it names, or it stays green under every mutation of that code that changes its output |
| mock echo | every collaborator is mocked and only the mock calls are asserted | it stays green under every mutation of the code it names that changes its output |
| framework | tests the language, a library or the framework (a getter returns its field, JSON round-trips), not this repo's logic | the behaviour it checks lives outside the repo |
| type echo | checks only what the type checker enforces (a field exists, a function is callable) | the type checker rejects the broken form |
| duplicate | asserts the same behaviour, at the same level, as a test that stays | every mutation that turns the candidate red turns the test that stays red too |
| dead | skipped, marked todo, or never collected, with no issue saying when it returns | it doesn't run today, and its skip reason and history don't name flakiness (a flaky skip gets an R12 card instead) |
| snapshot sprawl | a large snapshot no assertion narrows, updated in bulk in its history | its history shows bulk updates with no narrowed assertion; delete it, or with the user's yes replace it with the narrow assertion it needs |

Never a candidate:

- a test added with a bug fix (its commit, PR or a comment names the fix or an issue), however trivial it looks;
- a guard for a security limit or a contract;
- a control: a baseline, negative case or canary, marked as one by a comment, its name or its file;
- a flaky test: it gets a card (R12), never a deletion that hides it.

## Steps

1. **Scope** (Scope first): a package or a folder, and which categories (default: all). Replacing a snapshot with a narrow assertion needs the user's yes; the default is delete-only.
2. **Baseline** (R6): make R1's local clone in the work folder at the recorded commit and install there. Run the suite in it through R4's load wrapper, and record the test count and suite time. A red baseline stops the run.
3. **Budget** (R8), before any model spend: get one approval and a cap on the range `upkeep-plan.mjs estimate` gives for the whole run. Say in it that at the cap proving stops, and steps 6 to 8 still deliver what was proven.
4. **Nominate:** fan out cheap workers, one chunk of test files each, each given this file. Each returns candidates as file, test name, category and one line on why. A nomination is not a finding.
5. **Prove each candidate** with the most capable model: read the test, the code it names and its history (blame or `git log` on the test, for the bug-fix rule), run it green on an unmodified copy, then get the proof its category names. Mutate only in a clone (R1), one per prover, restoring each mutated file before the next mutant; never in the branch agent's worktree. Every test run goes through R4's load wrapper with `--no-record`. No proof: it stays. Check the spend (R8) after each candidate and stop proving at the cap: the candidates left stay, and the report counts them.
6. **Delete** through R1's branch agent, on the purge branch at the recorded commit after its frozen install: the proven tests, and fixtures and helpers left with no user. One commit per category, its message listing each test and its proof.
7. **Verify** in the branch agent's worktree: the suite (through R4's load wrapper, a whole-suite run) and the repo's CI checks pass. Where the repo measures coverage, any drop is on lines a remaining test or the type checker still guards, or the report names it. Record the new count and suite time.
8. **Open the change:** the pre-PR review (rules.md), its fixes made by the branch agent; Step 0 in swf:verbs, push the branch, then `open-change` with the report as its body. Tie a card only if the user names one.

## Report (the PR body)

Tests and suite time before and after; deletions per category, each test with its one-line proof;
candidates that stayed and why (a bug-fix guard, no proof, not reached before the cap); flaky tests filed as cards.

## Check

The run fails when the baseline was red, a deletion has no recorded proof, the suite or a CI check fails
after deletion, or a test added with a bug fix was deleted.

## Run record

After step 8, append one line to the ledger as optimize-comments'
[RUN-RECORD.md](optimize-comments/RUN-RECORD.md#run-record) shows, with `skill` `test-purge`, `metric`
and `value` null, `comparable` `mode=full`, and `report` null. `check` is `partial` when the cap left candidates unproven. Add `cases`, the scope's test cases the purge left:
`suite.after.cases` from `node ~/.claude/swf/bin/swf-test-delta.mjs <branch agent's worktree> --base <recorded commit> --scope <scope> --json`
once step 7 passes. The next due point counts growth from it (survey.md "Due"), so the tests a purge
deletes never raise it.

## Kept and committed

| File | Kind |
|---|---|
| `settled.jsonl` | record |
