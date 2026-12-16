# Keeping a suite from growing forever

Research for issue #142: what stops a test suite growing at write time, so the `test-purge` gardener runs less. Decisions first, then the sources behind them and a try-out on this repo.

## Decisions

| Idea | Verdict | Where it lives |
|---|---|---|
| 1. Extend before you add | **Adapt:** a new *case* of a tested behaviour extends that test; a new *behaviour* still gets its own named test | `write-tests` rule; on-demand `tests` rule at the first test-file edit |
| 2. Test a rule once, at the lowest layer that can prove it | **Adopt,** with the wiring caveat: higher layers get one test per outcome their wiring produces | `write-tests` rule; on-demand `tests` rule |
| 3. A test-delta line in the pre-PR gate | **Adapt:** a computed line (`bin/swf-test-delta.mjs`) in the PR body and in the pre-PR reviewer's brief, so the reviewer challenges net growth; not a limit | `rules.md` pre-PR gate; the tool is the check |
| 4. Pair deletes with adds | **Adopt,** with a proof per deletion (the survivor and the break that turns it red) | `write-tests` rule; on-demand `tests` rule |
| Mutation testing as a value check | **Keep as is** (already in `write-tests`); no gate: a full run is too costly to put in front of every PR | `write-tests` "Let a tool answer" |
| Test impact analysis | **Drop for growth.** It cuts the cost of running a big suite, never its size; relevant to #133, not here | nowhere |
| Threshold-triggered `test-purge` | **Built (#145):** due at +20% cases since the last purge, at least 50 | upkeep's survey and launch check; the nightly maintenance `upkeep-due` step |

## What lean-suite teams do at write time

**Google.** *Software Engineering at Google* sizes tests by the resources they use, and separately suggests a mix by scope of roughly 80% narrow (unit), 15% integration and 5% end-to-end ([ch. 11](https://abseil.io/resources/swe-book/html/ch11.html)). Its maintenance claim is that the ideal test is unchanging: it changes only when requirements do. The means are testing through public APIs, asserting state over interactions, one test per behaviour rather than per method, and DAMP over DRY ([ch. 12](https://abseil.io/resources/swe-book/html/ch12.html)). Mock-heavy tests become change detectors that need upkeep and rarely catch bugs ([ch. 13](https://abseil.io/resources/swe-book/html/ch13.html)). Larger tests cost more and rot without an owner, so each test stays as small as fidelity allows ([ch. 14](https://abseil.io/resources/swe-book/html/ch14.html)). "One test per behaviour" is why idea 1 is adapted: extending is for a new case of the same behaviour, never for packing behaviours into one test.

**Pyramid versus trophy.** Fowler's pyramid wants many low-level tests and few UI tests, and reproduces a bug a high-level test found in a unit test first ([TestPyramid, 2012](https://martinfowler.com/bliki/TestPyramid.html)). Vocke's "Avoid Test Duplication" is the direct source for idea 2: push tests as far down as you can, write the lower test when a higher one catches something, and delete higher tests that re-check what lower ones cover ([The Practical Test Pyramid, 2018](https://martinfowler.com/articles/practical-test-pyramid.html)). The trophy ([Dodds, 2021](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications)) and the honeycomb ([Spotify, 2018](https://engineering.atspotify.com/2018/01/testing-of-microservices)) put the weight on integration tests. Fowler shows the disagreement is mostly about what "unit" means (solitary versus sociable), not about whether duplication is fine ([2021](https://martinfowler.com/articles/2021-test-shapes.html)). No source defends asserting the same rule at several layers.

**Mutation testing as a value check.** Google runs mutation testing only on a diff's changed lines, suppresses mutants on uninteresting lines, and shows the survivors in code review ([Petrović & Ivanković, 2018](https://research.google/pubs/state-of-mutation-testing-at-google/); [at scale, 2021](https://arxiv.org/abs/2102.11378)). Developers shown mutants wrote more and better tests ([2021](https://arxiv.org/abs/2103.07189)). This flags *missing* tests, not redundant ones. For finding tests safe to drop, the source found here is kill-based reduction: a test that kills no mutant the others don't can go, and the reduced suite keeps the same kills at the version where it was reduced, though its fault detection can drift as the code changes later ([Shi et al., FSE 2014](https://mir.cs.illinois.edu/gyori/pubs/fse14reduction.pdf)). That drift is why a deletion is proved per change, not once. Idea 4's proof (the break that turns the survivor red) is that check, done by hand for the one mutant the deleted test was named after. StrykerJS can rerun only the mutants a change touches ([`--incremental`](https://stryker-mutator.io/docs/stryker-js/incremental/)), which is the affordable way to run it on a PR where a repo has it set up.

**Test impact analysis.** Azure DevOps TIA ([docs](https://learn.microsoft.com/en-us/azure/devops/pipelines/test/test-impact-analysis)), Meta's predictive test selection ([Machalica et al., 2019](https://arxiv.org/abs/1810.05286)), Google's TAP ([Memon et al., 2017](https://research.google/pubs/taming-google-scale-continuous-testing/)) and Jest's `--findRelatedTests`/`--changedSince` ([docs](https://jestjs.io/docs/cli)) all run fewer tests per change. None claims a smaller suite; Microsoft's page takes growth as the given. `node --test` has no impact-based selection ([docs](https://nodejs.org/api/test.html)). TIA hides growth rather than preventing it, so it is dropped here.

**Does a visible test count change what reviewers do?** No study found. Idea 3 is adapted for that reason: a bare number in a PR body has no evidence behind it, so the number goes to the pre-PR reviewer, whose brief already asks for an adversarial read, and `write-tests` tells that reviewer what to challenge (an added case of a behaviour already tested, a rule re-asserted at a second layer).

## Measuring it

- **Size and runtime over time:** `swf-test-delta.mjs` gives each PR's net cases and the suite at both ends; summed over merged PRs it is the growth curve. This repo went from 15 to 829 cases (1 to 41 files) in its first three days, about 270 cases a day.
- **Coverage kept:** a deletion is safe when the break its test was named after still turns a surviving test red (the per-deletion proof); a mutation run on the touched module before and after is the stronger check where the repo has a mutation tool.
- **Bugs caught:** not measurable here yet; the flaky-test and escaped-bug cards are the signal to watch.

## Prevention and the cure

`test-purge` deletes tests that would not catch a real break, at a high cost, on demand. Prevention cuts what it finds in two ways: rules 1 and 2 stop the duplicates it mostly deletes from being written, and rule 4 deletes the ones a change obsoletes while the author still knows why. What is left for the gardener is drift nobody saw: tests made redundant by many small changes. A threshold runs it when that drift is likely rather than by hand: a scope is due once its cases grew by 20% since the last purge, and by at least 50, read with `swf-test-delta.mjs --base <last purge commit> --scope <scope>` (#145).

## Try-out on this repo

Rules 2 and 3 were applied to a sample of ten test files (about 258 cases) chosen because they test the same code at two layers: `swf-guard` and `swf-guard-cli`, `swf-profile`, `manager-session`, `swf-capacity`, `swf-load`, `twg-json`, `jira-claude-session`, `swf-unpushed`, `swf-worktree-owners`. A fresh-context reviewer looked for tests that are provably redundant; each removal below was proved by applying the break it was named after and watching a surviving test go red.

- **Found little:** 5 of about 258 cases (2%), plus one redundant assertion left in place because its test's name needs it. The suite's size is mostly real behaviour; its cost is per-test setup (the `upkeep-run` pipeline rebuilt per test, #133), which rule 2 also addresses: #133's fix direction (call stage functions in-process, keep a few end-to-end CLI tests) is rule 2 applied.
- **Removed:** three `example N parses` cases in `swf-profile` (the detailed test for each example now parses through the same path), one duplicate parse of this repo's own profile (merged into the #125 test), and five of the six declaration shapes the `swf-guard` CLI test re-asserted over the `declaredNames` unit tests (one shape stays, proving the CLI reports the declaration's line).
- **Kept, and why:** the hook and CLI tests of the write guard look like the same decisions twice, but `ruleAllows` and `parseRules` have no unit tests, so each layer is the only proof of its own path. Exporting and unit-testing them would let each layer shrink to one allow and one deny; that belongs to the next change there, not to a sweep.

| Full `npm test`, serial host, 2026-12-09 | Files | Cases run | Declared cases (`swf-test-delta`) | Duration |
|---|---|---|---|---|
| Before (`75ac2d1`) | 41 | 937 | 829 | 295.0 s |
| After the sample (`4c23228`) | 42 | 938 | 833 | 295.6 s |

The sample removed 4 cases and 5 CLI spawns' worth of assertions (that test went from 2.5 s to 1.9 s); the new `swf-test-delta` and test-path tests added 5 cases and a file. The runtime change is inside run-to-run noise: a 2% redundancy rate cannot move a suite whose time is setup in one file. Prevention's value is in the slope, not a one-off cut: the suite went from 15 to 829 declared cases in three days.
