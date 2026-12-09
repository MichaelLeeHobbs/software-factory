# Adding tests

Read before adding or changing a test.

A suite only shrinks if you stop it growing here. Examples are in the `swf:write-tests` skill.

- **A new case of a tested behaviour extends that test.** Search the test files for the function, route or error text first. A new behaviour gets its own test, named for it.
- **Pin a rule once, at the lowest layer that can prove it.** The cases go against the function that decides it. A CLI, hook, route or screen above it gets one test per outcome its wiring produces, not the cases again.
- **Delete what your change makes redundant, in the same PR,** with the proof in the PR body: the surviving test and the break that turns it red.
