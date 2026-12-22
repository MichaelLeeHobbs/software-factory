---
name: write-tests
description: >-
  Use whenever you write, change or review a test, or ask whether a green suite means anything: stops
  tests that pass while proving nothing (vacuous asserts, tests encoding the bug, sleeps, broad mocks)
  and says what to do with a flaky one. NOT for choosing a runner or setting up CI.
metadata:
  group: "Building"
  summary: "Write tests that prove something, and handle flaky ones"
---

# Writing tests that mean something

A suite that fails when the code is fine gets fixed within the hour, because someone is staring at red. A suite that passes when the code is broken is invisible and survives for months. This skill is about the second one. Every trap in [references/traps.md](references/traps.md) is a real incident where a green suite hid a live defect, and almost none were caught by reading the diff.

## The one question

> **If I broke the thing this test is named after, would this test fail?**

The habit that answers it:

```
break the code the test names   ->  run that test  ->  expect RED
put it back                     ->  run that test  ->  expect GREEN
```

Do it for every test that guards something load-bearing: the specific test, not the whole suite.

**The habit proves it once; an artifact proves it on every run.** Breaking the code in a scratch buffer leaves nothing behind, so nobody later can tell a proved test from an unchecked one. For anything load-bearing, turn the broken input into a checked-in case the test must reject, or let a tool compute it on every run.

## Before you write

1. **Write down what the code is supposed to do** in a sentence, then check it against the code. Most of these traps were caught that way.
2. **Ask what the code branches on.** The fixture must make those two things different. If you can swap them and the test still passes, the test isn't about them.
3. **Ask which level the bug lives at.** If the fix was "add a middleware", a unit test of the handler proves nothing. Test where the wiring is.

## Before you add a test: does it need to exist?

Every test is paid for on every run and again whenever the behaviour it pins changes; a rule pinned in five places breaks five tests. Nothing prunes a suite at write time unless you do. Why these three, and what was dropped: [references/suite-growth.md](references/suite-growth.md).

1. **A new case of a tested behaviour extends that test.** Search the test files for the function, route or error text first. A new behaviour gets its own test, named for it.

   ```js
   // Fails: a second test for a case of a behaviour a table already drives
   test('rejects names over 64 characters', () => assert.equal(validName('x'.repeat(65)), false));
   // Passes: the case joins that table
   for (const [name, ok] of [['ada', true], ['', false], ['x'.repeat(65), false]])
     test(`a name of ${name.length} characters is ${ok ? 'valid' : 'invalid'}`, () => assert.equal(validName(name), ok));
   ```

2. **Pin a rule once, at the lowest layer that can prove it.** The rule's cases go against the function that decides it. The CLI, hook, route or screen above it gets one test per outcome its wiring produces (allowed, refused, error shown), not the rule's cases again. When a higher test finds a bug no lower test caught, add the lower test. A bug in the wiring itself is proved at the wiring (trap 6).

   ```js
   // Fails: the CLI is spawned once per declaration shape the declaredNames unit tests already cover
   for (const shape of ['function', 'arrow', 'generic arrow', 'static method', 'object method']) test(`check catches a ${shape}`, () => spawnCheck(shape));
   // Passes: one spawn proves the CLI reports what declaredNames finds, at its file and line; the shapes stay in the unit tests
   test('check reports a copy at its file and line and exits 1', () => spawnCheck('static method'));
   ```

3. **Delete what your change makes redundant, in the same PR,** with the proof in the PR body: the surviving test that makes each of its assertions, and the break that turns that test red.

   ```text
   Fails: the PR moves parsing from parseV1 to parse and adds parse tests; parseV1's tests stay, run through a shim.
   Passes: it deletes them; the PR body says "parse.test 'rejects a missing key' goes red when the key check in parse is removed, the break the deleted parseV1 test was named after."
   ```

## The traps, by shape

Full catalogue with worked examples in [references/traps.md](references/traps.md):

1. **The assertion doesn't test the thing:** it would hold with the feature deleted; the fixture collapses the distinction, or is one the product never builds; the query matches more than you meant; the implementation is copied into the test; mocks so broad nothing computed is asserted.
2. **Green for the wrong reason:** the test encodes the bug; two faults cancel; it passes via a path you didn't mean; mocks drifted from the code.
3. **The suite lies about what ran:** probe-and-skip; a file that never loaded, hidden in the test count; a "must" in a document nothing runs; a guard with a hole; a guard naming a structure that moved.
4. **Shared state and ordering:** shared identities, state wider than the test owns, partial resets, file order, exact counts with no reset on the way in, hand-assigned ports, cleared call history with live stubs, deleting a directory something still writes.
5. **Time and concurrency:** sleeps, timestamps as unique ids, pinning a race winner, timeouts tuned to a contended resource, timed-out bodies that keep running, lock scenarios that outlive the test, fixtures whose cost grows with the repo, cold compiles in a timed assertion, reading an effect before it ran.
6. **The wrong level:** unit-testing wiring; a guard test that doesn't prove the handler never ran and an authorized request still does; raw strings the code never sees; covering one call site; enumerating cases where a structural check belongs; browser or database behaviour asserted against a simulation; the wrong projection; positional tests that pass because the fixture fits on screen.

## Two rules that generalise the rest

- **Prefer a check that catches the next one** over one that catches the one you found. Listing the three routes that leaked won't notice the fourth; a structural check over all routes will.
- **A guard is code.** Break the thing it exists to catch, the way the original incident broke it, and watch it go red. Then commit that broken input as a case the guard must reject. A guard nobody has seen fail is indistinguishable from one that can't.

## Let a tool answer the one question

A mutation testing tool (Stryker for JavaScript and TypeScript, PIT for the JVM, mutmut or cosmic-ray for Python, go-mutesting for Go) changes operators, constants or return values and reports which changes the tests missed. Point it at the riskiest code, not the whole tree. Triage each survivor: does it change behaviour the contract requires, or is it equivalent to the original ([equivalent mutants](https://stryker-mutator.io/docs/mutation-testing-elements/equivalent-mutants/))? Add coverage for a required behaviour; record the evidence for an equivalent one; never change the implementation just to raise the score. Record the score, reviewed survivors and exclusions before setting a build threshold. A score a build enforces outlasts an opinion from reading.

## What lint should catch

A linter decides these from the code alone, so nobody should find them in review. Turn them on where the repo lints its tests (a shared config that has them wins; `swf:upkeep` guardrails adds them with today's findings baselined). Rule names are the same under `vitest/` (`@vitest/eslint-plugin`) and `jest/` (`eslint-plugin-jest`).

| Pattern | Rule |
|---|---|
| A test with no assertion | `expect-expect`, with the repo's own assertion helpers in `assertFunctionNames` |
| `expect(x)` with no matcher, a matcher never called, a `.resolves` nobody awaits | `valid-expect` |
| An assertion inside an `if` or a `catch`, skipped without a trace | `no-conditional-expect` |
| Only truthiness, being defined or not throwing, where the value is known | `no-restricted-matchers` on `toBeTruthy`, `toBeDefined`, `not.toThrow`, each with a message naming the exact matcher to use. With `node:test`, `no-restricted-syntax` on `CallExpression[callee.object.name="assert"][callee.property.name="ok"] > Identifier.arguments:first-child` |
| A focused or skipped test left behind | `no-focused-tests`, `no-disabled-tests` |

Lint can't tell that an exact assertion would hold with the feature deleted, that a fixture hides the difference, or that a mock answers for the code: those stay with the one question above and the reviewer.

## Flaky tests

A test that fails and then passes on a rerun with no code change gets its own card or issue (rules.md, flaky tests): `file` it with the verbs ([verbs](../verbs/SKILL.md)), naming the test, both runs and the failure output, unless an open one already covers that test. A green rerun never ends it. Before calling it flaky, check traps 4 and 5 and section 6.7: much "flake" is shared state, timing or layout, deterministic once found.

## Before you open the PR

- [ ] **Break the fix and watch the right test fail,** then commit the input that made it fail.
- [ ] **Mutation-check anything load-bearing** (a guard, a projection, a scope filter): change the value the assertion depends on and confirm the test notices, with a tool where your stack has one.
- [ ] **A gate or state machine gets a table test of every state × input** that asserts the exact outcome, refusals included (which refusal, not just "rejected"). Write the expected table from the spec, not the code.
- [ ] **Confirm it passed via the path you meant:** put a temporary failure inside the branch you think runs. If the test still passes, it isn't running there.
- [ ] **Read the file-and-test split, not just the test count.** A file that failed to load reports zero failures.
- [ ] **Run the slow suite too** if there is one: layout, real events and focus order live there.
- [ ] **Read the test delta** (`node ~/.claude/swf/bin/swf-test-delta.mjs`). For each added case, name why no existing test could take it; for net growth with no new behaviour, find the duplicate. For each edited case, and the lines changed outside cases (helpers, fixtures, setup, generated cases), check that nothing is asserted more loosely than before. Reviewing, ask the same.
- [ ] **Search your diff for the tells:** an assertion that holds with the feature removed, an unscoped lookup, a fixture literal where a factory exists, a fixture whose two names are the same string, a sleep, a hardcoded port, an exact count, a new "must" with no test behind it, a claim about a real browser or database asserted against a simulation.

## Check

The skill worked when, for every load-bearing test you wrote or changed, you can name the break you made and the red run it produced, and the broken input is committed as a case or caught by a mutation run. A test you never saw fail doesn't pass this check.
