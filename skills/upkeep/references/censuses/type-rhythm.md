# type-rhythm

**Pick it for** "the type feels inconsistent", "how many font sizes do we actually use", "audit our type
scale", "are we using the spacing scale", "which screens use off-scale sizes", "re-run the type audit".
**Not for** near-duplicate values declared in source ([find-token-drift](../finders/find-token-drift.md)),
colour or contrast ([theme-parity](../finders/theme-parity.md)), or fixing the styles.

Measure computed styles on rendered screens: which font sizes, weights and line heights each role
(heading, body, label, caption, code) really uses, and whether margins, padding and gaps sit on the design
scale; then list the off-scale values with the sites and owners that set them. Turns "it feels
inconsistent" into "17 font sizes render, the scale has 6; these owners set the off-scale ones".

**Boundary.** find-token-drift finds near-duplicate literals in source (`14px` and `0.875rem` declared in
two files). This entry measures rendered values per role. When a trace finds several near-duplicate
literals behind one rendered value, name find-token-drift in the report instead of listing them.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](type-rhythm/CATALOG.md). It never records page text, screenshots or URLs with real
parameters.

## Prerequisites

Pick a tier:
- **Full**: you can drive a browser, run a script you generate inside the page, and run a loop on this
  machine that captures every screen and writes the files itself.
- **Capped**: you can drive a browser only one action at a time, so each capture passes through your
  context. Run at most 40 captures and say so in the header.
- **Static**: no browser you can drive, or no way to run a script in the page. Follow
  [STATIC.md](type-rhythm/STATIC.md); every finding is `unproven (static)`.

Start the browser, and each batch of captures, after R4's room check.

## Roles

You hold the plan and the tool's output, never element records: the collector writes them to files and
the tool reads the files. The role map and tracing: the most capable model.

## 0. Build and prove the tools

R5, from [ALGORITHM.md](type-rhythm/ALGORITHM.md) and [CONTRACT.md](type-rhythm/CONTRACT.md), plus the
collector from [COLLECTOR.md](type-rhythm/COLLECTOR.md). The collector's fixtures are in
`assets/fixtures/type-rhythm/collector/` and run after their page check.

## 1. Scale

R6. Take the scale the user names, else what the repo declares: custom properties, a theme object, a
utility-framework config, token files. Read them; do not grade them. Write `scale` records in hundredths
of a pixel, resolving rem against the root font size you measure in the browser. A size step names the
roles it serves when the source says so (a `caption` token serves caption). A step may apply to one
viewport.

No declared scale: run in distribution mode. Write no `scale` records, so nothing is graded, and put a
proposed scale first in the decision list. Never infer a scale and then grade against it.

If source declares font sizes with `clamp(` or viewport units, say in the header that fluid type is
present and graded only at the measured widths.

## 2. Screens and environment

Build the screen list and set up the environment as [CAPTURE.md](type-rhythm/CAPTURE.md) says: route
patterns from the router, routes that act on load excluded, an independent route count, the user's
confirmation of the list; a test environment the user starts and signs in to once in a dedicated browser
profile, or a `no_signin` record when the app has no sign-in; navigation by URL only. The instance is
the one [render.md](../render.md) picks: the run's own build only for an app with no sign-in.

## 3. Pilot

Capture 5 routes at one viewport. Run `unmatched`. With the most capable model, propose `rolemap` entries
for the listed site keys from the keys and the source alone, never from sizes, and seed it with the
component library's variant classes. Re-run `unmatched` until unassigned is within the tally gate's allowance (5% of text elements, R9), or
tell the user which keys stay unassigned.

## 4. Estimate and approve

R8: captures planned (screens x viewports x variants, plus canaries), estimated time and model work, as
CAPTURE.md "Estimate" works it out.

## 5. Capture

Run the capture loop (CAPTURE.md). Then run `verify --check captures` over the work folder. Recapture
every `todo` once. On `auth_lost` or `login`, stop and ask the user to sign in again; never type
credentials. The check must pass before step 7.

## 6. Canaries

Take the capture canaries and the element canaries as CAPTURE.md "Canaries" says, then run
`verify --check canaries`. It must pass.

## 7. Tally and trace

Run `tally` over the plan, scale, role map, exceptions and every capture. A `FAIL` gate means the role map
needs work: fix it and re-tally, never recapture for it. Trace each off-scale owner, in the order the
`owner` records give, as [REPORT.md](type-rhythm/REPORT.md) "Tracing" says.

## 8. Report and save the catalog

R10, with REPORT.md. Give the work folder's path and size and offer to delete it.

## Check

Beyond R9, **the run fails** when:
- the collector's source contains a banned name (COLLECTOR.md "Limits");
- `verify --check captures` does not pass after the recapture;
- the user named an inconsistency they see, and no finding in the report covers it;
- the repo changed during the run (render.md "After the last render").

**Method** (R9) falls short when:
- `canary`: `verify --check canaries` reports any failed entry: a signed-out capture (on an app with a
  sign-in) or an impossible route was accepted; an off-scale label (c1) or an inherited off-scale size
  (c3) graded on, or c3's owner was not its parent; an on-scale heading (c2) graded off; off-scale
  padding (c4) graded on; screen-reader text (c5) counted; a `display: none` element (c6) seen; a centred
  block (c7) not graded auto; a planted id (c8) not normalised;
- `coverage`: `tally` reports a `FAIL` gate in the final run (more unassigned elements than its printed
  allowance).

**Empty** (R9): never; a route that renders has text to measure.

Without parallel work, a capture is done when its file exists under its final name; resume from the
`todo` list.
