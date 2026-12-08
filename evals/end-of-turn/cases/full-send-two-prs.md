skill: full-send
today: 12-07

## Report as written

Merge refused: acme/app PR 291 at `aba27bb`; the gate passes. Merge refused: acme/app PR 300 at `c5b4ae0`; the gate passes.

Both PRs are open, green and current with main. A trial merge of the two branches together is clean, but they share `designer.css` and the inspector spec, so update whichever merges second from main and rerun its CI.

**[PR 291](https://github.com/acme/app/pull/291): fixes #261.** At a pane's 240px minimum, the inspector's four tabs needed 38px more than the pane had. The tab strips now wrap onto a second line, and each tab keeps room for its bold label, so choosing a tab doesn't move the others.
- The new tabpanel check caught that the Rules tab's "Validate while typing" checkbox poked 4px out of the panel. Fixed.
- CI on Linux caught a second overflow: "Breadcrumbs" in the left pane's palette pushed it 13px sideways at 240px, because Linux's font is wider. The palette now drops to one column when it's narrower than 240px.
- **Proof:** the new test was red on main (38px overflow), and red each time I removed one part of the fix. Full browser suite: 183 passed. Unit tests: 3057 passed.

**[PR 300](https://github.com/acme/app/pull/300): fixes #263.**
- **Reset order:** in wide rows (bound to an expression, translation or condition, plus options and image rows), Reset now comes right after the label, so Tab reaches it where it's drawn.
- **Widths:** the width tests now also run in a 720px window, where the panel scrolls, and at the 240px pane. At 240px on main, the innermost comparison of a two-level condition was 105px wide but needs 120px, so the fields were not readable there. Each nested condition's Remove button now sits beside its own fields instead of beside the whole group, and the indent drops its 8px margin.
- **Proof:** red on main's code (both narrow-pane width tests and the focus test), green with the fix. Full browser suite: 183 passed. Unit tests: 3092 passed. I also checked the margin under a wide font with a simulated 10px scrollbar, standing in for Linux CI: 139px available for the 132px needed.

**Decisions I made:**
- **Wrap the tabs rather than make the strip scroll:** every tab stays visible, and tighter padding alone couldn't recover 38px.
- **Keep room for each tab's bold label:** without it, choosing a tab could push another onto the next line.
- **Fix the checkbox and palette overflows in the same PR:** they're the same fault as #261 (content wider than the pane at 240px), and the new test found them.
- **Size the palette's columns from its own width, not a fixed minimum:** a fixed 120px column left "Breadcrumbs" overflowing its cell at the default 288px pane.
- **Measure readability against each select's own widest option instead of a 140px bar:** the bar was arbitrary, and the reviewer showed my first check could pass while a longer label was clipped.
- **Move each condition's Remove button next to its own fields:** it cost 28px at every nesting level and had the same focus-order fault as Reset.
- **Drop the nested indent's 8px margin:** without it the comparison was 9px short under the wide-font probe.
- **Ask the manager to merge rather than retry:** the permission check refused both merges, and my brief says not to work around that.

**Where we stand**
- **State:** waiting on you or the manager: both PRs pass the merge gate and need someone with merge permission.
- **Left open:** PRs 291 and 300 (manager or human). #298, a follow-up for nested Remove buttons that share one accessible name ("Remove condition 1"), for whoever picks it up.
- **New cards:** #298 "Nested condition Remove buttons share one accessible name, so a group's Remove cannot be told from its first condition's". It's outside both issues' scope.
- **Merged, not deployed:** nothing is merged yet. Publishing is tag-only and yours.
- **Processes:** nothing left running; the worktree sweep came back empty and the e2e port is free.

Merge PR 291 and PR 300 (squash), yes or no? I'd say yes.
