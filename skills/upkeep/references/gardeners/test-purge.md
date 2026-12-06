# test-purge

**Pick it for** "purge the tests", "delete the useless tests", "the suite is bloated", "which tests can
go", "cut the low-value tests". **Not for** measuring slow, flaky or weak tests
([test-garden](test-garden.md), which never deletes), writing a test (`swf:write-tests`), or one test.

Deletes tests that cost run time and reading time but wouldn't catch a real break, and delivers them as
one PR. Every deletion names its category and the proof that nothing is lost. From the run protocol it
uses R2, R3, R4, R6, R8, R9's "a check that could not run has failed", R11 and R12; it plants no canaries
and builds no tool. Unlike other entries it commits: one branch, one PR, opened with the verbs and merged
only with the go-ahead swf:verbs "Merging" requires.

## Low-signal categories

A test is a candidate only when it fits one of these:

| Category | Looks like | Proof it can go |
|---|---|---|
| tautology | asserts a value it just set, a constant against itself, or a mock's own return value | break the code it names (swf:write-tests' one question): it stays green |
| mock echo | every collaborator is mocked and only the mock calls are asserted | break the code: it stays green |
| framework | tests the language, a library or the framework (a getter returns its field, JSON round-trips), not this repo's logic | the behaviour it checks lives outside the repo |
| type echo | checks only what the type checker enforces (a field exists, a function is callable) | the type checker rejects the broken form |
| duplicate | asserts the same behaviour, at the same level, as a test that stays | break the code: the test that stays goes red |
| dead | skipped, marked todo, or never collected, with no issue saying when it returns | it doesn't run today |
| snapshot sprawl | a large snapshot no assertion narrows, updated in bulk in its history | its history shows bulk updates with no narrowed assertion; delete it, or with the user's yes replace it with the narrow assertion it needs |

Never a candidate:

- a test added with a bug fix (its commit, PR or a comment names the fix or an issue), however trivial it looks;
- a guard for a security limit or a contract;
- a flaky test: it gets a card (R12), never a deletion that hides it.

## Steps

1. **Scope** (Scope first): a package or a folder, and which categories (default: all). Replacing a snapshot with a narrow assertion needs the user's yes; the default is delete-only.
2. **Baseline** (R6): branch from the default branch, run the suite, and record the test count and suite time. A red baseline stops the run.
3. **Nominate:** fan out cheap workers, one chunk of test files each, each given this file. Each returns candidates as file, test name, category and one line on why. A nomination is not a finding.
4. **Budget** (R8): the candidate count times step 5's cost per candidate.
5. **Prove each candidate** with the most capable model: read the test, the code it names and its history (blame or `git log` on the test, for the bug-fix rule), and get the proof its category names. Break the code in a clean copy in the work folder, never the checkout. No proof: it stays.
6. **Delete** the proven tests, and fixtures and helpers left with no user. One commit per category, its message listing each test and its proof.
7. **Verify:** the suite and the repo's CI checks pass. Where the repo measures coverage, any drop is on lines a remaining test or the type checker still guards, or the report names it. Record the new count and suite time.
8. **Open the change:** the pre-PR review (rules.md), then `open-change` with the report as its body.

## Report (the PR body)

Tests and suite time before and after; deletions per category, each test with its one-line proof;
candidates that stayed and why (a bug-fix guard, no proof); flaky tests filed as cards.

## Check

The run fails when the baseline was red, a deletion has no recorded proof, the suite or a CI check fails
after deletion, or a test added with a bug fix was deleted.

## Run record

After step 8, append one line to the ledger as optimize-comments'
[RUN-RECORD.md](optimize-comments/RUN-RECORD.md#run-record) shows, with `skill` `test-purge`, `metric`
and `value` null, `comparable` `mode=full`, and `report` null.
