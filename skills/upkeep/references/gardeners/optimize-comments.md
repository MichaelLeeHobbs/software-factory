# optimize-comments

**Pick it for** "clean up these comments", "strip the comments", "remove useless JSDoc", "the comments are
out of date", "too many comments", "this file is over-commented". Works on a file, a diff or a package.
**Not for** a general code review, TODOs tied to issues ([triage-todos](triage-todos.md)), or generated or
vendored files.

Every comment is paid for on every read, and a stale one is worse than none: the agent believes it. So the
default verdict is **Delete**, and a comment has to earn its place. This entry edits comments (and, with
permission, renames tests and private names); it builds no tool and plants no canaries. From the run protocol it uses R1
(work folder, no commits), R3, R9's "a condition that could not be checked counts as holding" and R12; its report and run
record are in [RUN-RECORD.md](optimize-comments/RUN-RECORD.md).

## The keep test

Keep a comment only when all four hold:

1. **An agent editing this code would act differently without it.** Write down the edit an agent would
   make without it and what that edit breaks: wrong output, a crash, data loss, a security hole, a broken
   contract, a failed build, a test that passes while proving nothing, or a cost that only shows under
   real load (an index that slows every write, a query that scans the whole table, a call that blocks the
   event loop). Less tidy is not breakage, nor is a speed difference a local run shows. No named edit, no
   comment. Step 3 checks that the comment is true: a false one changes what an agent does too.
2. **The code and types cannot say it.** It is one of four kinds: an **outside fact** (a vendor limit, a
   spec rule, a runtime defect), a deliberate **oddity** an agent would otherwise "fix", a **caller rule**
   the types miss (what a caller must pass, do or expect: units, side effects, ordering, ownership; never
   what callers happen to do today), or a **security limit** (a trust boundary, a bound on untrusted
   input). "Reason" is not a kind. A "because" proves nothing: judge the fact it rests on.
3. **It cannot drift.** Neither the code nor the state of the repo owns the fact (see below), or the
   comment points to a lasting source: an issue, a spec section, vendor documentation, a decision record.
   A comment that says what the code does fails this, however accurate it is today.
4. **It is the shortest form that still does the job.** One clause beats a sentence; a sentence beats a
   paragraph.

**A reason never just vanishes.** A comment that passes rules 1 and 2 (it is one of the four kinds, and
it names an edit an agent would make without it and what that edit breaks) is kept, shortened, or moved
into a name or a test name that states it. It is deleted only when step 3 finds it false (Contradiction),
or cannot check it and it is not a kind that stays unverified. Failing rule 3 or 4 alone means Shorten or
Move, never Delete: cut the clause that drifts and keep the reason.

**Claims about the repo itself are always Delete,** except in a guard comment (below). How long
something takes, which step dominates, how big, how many, "cheap", what else shares a server or a file:
these go false when the repo changes, with no edit near the comment. Delete them whether or not they are true today.
Delete the clause that makes the claim, and the whole comment unless the rest passes the keep test alone.
A pointer to a recorded measurement may stay, without the claim. Go by who owns the fact: a limit set
outside the repo ("the runtime kills the process after 10s") is an outside fact.

**A comment records a fact, never excuses a shortcut.** "Vendor drops the first request after idle (issue
88)" is a fact that forces the code. "Quick fix, fine for now", "the delay gives the list time to render"
or "works around the race" argues that a hack is acceptable, and teaches the next agent to copy it. Never
Keep an excuse, and never Delete it silently, which hides the hack. A wait (a timer, sleep or retry that
lets something else finish) with no named cause is an Excuse, whatever else the comment says. "Long
enough" above a limit (how long before giving up) explains a timing choice: a guard comment (below).

**Fixed exceptions.** These stay whatever the test says, because a tool or a law reads them:
- license headers, copyright notices and attribution a license requires;
- active tool directives (lint suppressions, type-checker ignores, formatter and coverage markers), each
  with its one-line reason if it has one;
- deprecation markers that editors and linters act on;
- doc comments on the public API of a package that is published and whose docs a generator consumes;
- doc comments that are code: type annotations a type checker reads (JSDoc types in checked JavaScript,
  type comments in Python), and runnable examples a test runner executes (doctests).

**Guard comments are never cut.** Another pass acts on them and the code cannot show them: a test purge
deletes a control test whose marker is gone, a dedupe merges a copy kept on purpose, a "fix" drops a retry.
A guard comment is one that:
- marks a test as a control: a baseline, negative case or canary that must keep passing or failing
  whatever the change;
- marks a copy as deliberate, with or without its reason;
- explains a flake guard or a timing choice: a retry, wait, timeout, ordering or isolation step.

Its verdict is Keep, Shorten, Contradiction or Excuse, never Delete or Move, even when it fails
the keep test or makes a claim about the repo. Report what is wrong with it instead of cutting it.

## Step 1: scope

Use the scope and permissions the user gave. Settle only what changes the work: which files, whether code
changes (renames, test renames) are allowed, and whether the package is a published library. Generated
and vendored files are out. Without permission for code changes, edit comments only.

Offer the order and take the user's pick:
- **Cuts first** (the default): steps 2 to 5, with the findings in the report.
- **Cards first:** steps 2 and 3 edit nothing. The findings (each Excuse, each Contradiction, each expiry
  condition that is met) go to the user as cards under R12 first. Steps 4 and 5 run as a second pass on
  the user's go, after re-reading any file that changed since step 3.

Leave TODO, FIXME, HACK and XXX markers in place and list them for [triage-todos](triage-todos.md).

If you split the work, give each worker this file and its references, never a summary. Without parallel
work, take the files in order.

## Step 2: give every comment one verdict

| Verdict | When |
|---|---|
| **Delete** | Fails the keep test. This includes narration, doc comments that repeat a name or a type, section banners, commented-out code, history notes, and any comment describing what the code does |
| **Move** | Passes rules 1 and 2, and a name or a test can carry it. Delete the comment once one states the cause: a test's name or assertion message, or a name (`timeoutSeconds`, a type alias). If none does yet and code changes are allowed, rename the test or a name that is not public API of a published package, then delete. A change to what a type accepts, or to a public name, is a finding (R12), not a Move. Without permission, Keep or Shorten |
| **Shorten** | Passes the test with more words than it needs |
| **Keep** | Passes the test, or is a fixed exception or guard comment. Name its rule-2 kind, the edit it prevents and what that edit breaks, or which exception or guard it is |
| **Contradiction** | The comment states a fact that the code or a check disproves. Report both readings. Do not delete it to make the conflict disappear: it may be the only record of intended behaviour, and the code may be the bug |
| **Excuse** | The comment justifies a shortcut instead of stating a fact that forces it. Leave it in place and report it as a finding: the code it excuses, the fix (find the root cause the timer, retry or sleep papers over), or the issue to file (R12). If it calls itself temporary or names an issue, also list it for triage-todos |

Read [SHAPES.md](optimize-comments/SHAPES.md) for how the verdicts land on doc comments (with the rule for
typed languages), directives, commented-out code and what looks like a keep but is not.

**When two rules disagree,** the first that fits wins:
1. A fixed exception, or a TODO, FIXME, HACK or XXX marker: stays.
2. A security limit: never Delete. Contradiction if a check disproves it, Excuse if it defends a missing
   or weakened limit, otherwise Keep or Shorten. List any expiry condition for triage-todos.
3. A guard comment: never Delete or Move. Contradiction if a check disproves it, Excuse if it
   justifies a shortcut, otherwise Keep or Shorten.
4. Excuse, then a claim about the repo itself (Delete), then Contradiction, then the keep test.

**Check:** every comment in scope has exactly one verdict; every Keep and Shorten names its kind, the edit
and the breakage, or its exception or guard; every Move names the test, name or type that now carries it; and every
Excuse names the code it excuses and the fix or issue.

## Step 3: check before deleting

Read the code around each comment and enough of its callers to judge it. Narration can carry an outside
fact ("retry once" may record a vendor defect), so look for its source first.

Check the claim in every comment you would keep, whatever its kind: run it, read the library or the spec,
or find the issue or commit that recorded the failure. Then:
- **True:** keep it.
- **False:** Contradiction, reported with what disproved it.
- **Cannot be checked:** a caller rule, security limit or guard comment stays, marked unverified: it sets
  the contract or records intent rather than reporting a fact, so nothing else may state it. A comment
  that names a lasting source you cannot open stays, marked unverified. If the commit that added it
  describes the failure, keep it with a pointer to that commit. Otherwise Delete, and list its full text
  in the report so the author can restore it.
- **Checked in part:** cut the unchecked part, unless it is a caller rule, security limit or guard
  comment.

**Expiry conditions** ("revisit if", "until", "once X ships"): check the condition and report whether it
is met. Keep it, and list it for triage-todos, when it is not met and the claim it bounds passes the keep
test. Otherwise Delete, including a condition that stands alone, except in a guard comment: keep it and
report the met condition.

Read [EVIDENCE.md](optimize-comments/EVIDENCE.md) when you are unsure whether a test really pins a
behaviour, or whether a comment is a caller rule or narration.

**Check:** each Move names the test and the assertion that pins the behaviour, or the name or type
that now states it. Each Contradiction
lists both readings. Each Keep that is not a fixed exception says how its claim was checked.

## Step 4: shorten what stays

Cut each kept comment to its fact. Drop the subject when the code makes it plain ("vendor caps batches at
500" over "We need to do this because the vendor API caps batches at 500 items"). Keep the qualifier that
bounds the claim (a runtime version, a condition): a shorter comment must never claim more than the
original. Cut a clause that restates the code; keep one that names the breakage. Replace a long
explanation with one line and a pointer to the issue or decision record that holds the rest. If it is
still long with its condition and no record holds the rest, keep it and list it as a decision-record
candidate.

Add a comment only for a deliberate oddity you found evidence for in this pass, such as an issue or a
commit message that explains it. Never add a doc comment, a summary, a comment that describes the code, or
a comment that excuses a shortcut. Never shorten an Excuse into something that reads like a Keep. A
shortened guard comment keeps its mark ("control", "deliberate copy") and its cause.

## Step 5: verify and report

**Judge the keeps again.** Give every Keep and Shorten except fixed exceptions, with its code but not its
verdict, to a separate worker; without one, do it yourself as a fresh pass after the edits. If the second
reader would not keep it, it must name the keep-test rule it fails. Delete and report only when the
comment is not one of the four kinds, or the second reader can name no edit an agent would plausibly make
without it. When it disputes whether that edit breaks anything, or whether the fact drifts, keep it and
list it as disputed; when it disproves the claim, it is a Contradiction. A security limit or guard comment
stays and is reported.

Run what reads comments: the type checker, the linter, the formatter, the doc build for a published
package, and doctests. Any failure means a comment you removed was code: restore it and record it as a
fixed exception. When a Move renamed code, run the tests too, and undo the rename if they fail.

Show the diff and report everything RUN-RECORD.md "The report" lists. When the edits go into a PR, its
body carries the **Kept for a reason** list from that report, so the reviewer checks those keeps instead
of rediscovering what was cut. Then append the run record as it says.

**The pass succeeds when** every comment has one verdict, every Keep names its kind, the edit and the
breakage, or its exception or guard, the keeps were judged twice, no fixed exception or guard comment was removed,
and every check above passes. The pass fails when a check fails after restoring, a comment is unaccounted
for, a keep was judged only once, a guard comment was cut, or the run record is missing or disagrees with
this report's commit or check. A pass that kept unverified claims, or a cards-first pass that stopped
before its cuts, is `partial`.
