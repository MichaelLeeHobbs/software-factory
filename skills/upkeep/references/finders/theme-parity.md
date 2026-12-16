# theme-parity

**Pick it for** "check dark mode contrast", "audit our themes", "which colours are hard-coded to light
mode", "is dark mode accessible", "find contrast failures in every theme", "re-run the theme audit".
**Not for** a full accessibility audit (keyboard, screen reader, non-text contrast), visual design
review, or applying the fixes.

Render every screen of a web app in each theme (light and dark at least), measure text contrast on the
real rendered colour pairs against WCAG, find colours fixed to one theme, and report the few token edits
that fix most failures, each proven by re-rendering with the edit applied. Never estimate a ratio: the
tool computes every number. Never call a fix PROVEN without the re-render that shows it.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](theme-parity/CATALOG.md). It edits no tokens.

## Prerequisites

- You can drive a browser: load a URL, run script in the page, set the viewport, take a screenshot. If
  not, run the [static check](theme-parity/STATIC.md) instead and say so in the first line of the report.
- The instance: the run's own build when the app renders without a backend or sign-in, else one the
  user names, a local or test instance, never production ([render.md](../render.md)). The user supplies
  any login state and real record IDs. You never enter credentials or create accounts.

**Where data goes.** Never write text content into a row; use a hash of it. Keep screenshots in the work
folder and never send them to a model.

## Roles

You hold the plan and the tool's summaries, never the node rows. Render and collect without a model.
Attribution and choosing a fix: the most capable model. Render several pages at once only in batches
within your concurrency limit, each after R4's room check.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](theme-parity/ALGORITHM.md) and [CONTRACT.md](theme-parity/CONTRACT.md).

## 1. Inventory

R6, then:
- **Screens**, from the first source that exists: a list the user gives, the router configuration, a
  sitemap. Never crawl links and never guess route parameters. One instance per route pattern, plus any
  state the user names (an open dialog, an error banner) as its own screen. If the catalog holds
  `screens.jsonl`, start from it and add new routes.
- **Themes** and the switch for each: a media emulation, a class or attribute on the root element, a
  stored setting. Read it from source and write it down as a recipe.
- **Tokens**: each theme's colour tokens and their alias chains, from source (CSS custom properties, a
  token file, a theme object), with the selector or scope that sets each value.

## 1b. Canaries and budget

Plan the canaries in [CANARIES.md](theme-parity/CANARIES.md). Render 5 screens to measure seconds per
render, then estimate: screens times themes for the sweep, plus about 40% for proof, plus model tokens as
weighted tokens (R8). Show the route count, render count, projected time and tokens; get one
approval and a time cap (R8). Finish every theme of a screen before starting the next screen.

## 2. Render and collect

For each screen and theme: load it, apply the theme recipe, wait for the page to settle, inject the
canaries on the first screen, and run the collector [COLLECT.md](theme-parity/COLLECT.md) describes. A
redirect to a login page, an error page or a missing route is `blocked` with that reason, never
collected. Write one `render` record per screen and theme, then run `verify --check coverage`.

## 3. Measure

Run `measure` over every node row, then `parity` over the pairs, then `cluster`. Run
`verify --check canaries` on the canary pairs and the parity output.

## 4. Attribute, choose and prove

For the top 10 clusters and every fixed colour that fails in some theme, follow
[PROVE.md](theme-parity/PROVE.md): attribute each side to a token with a confidence label, pick a fix from
the `candidates` table, inject it, re-collect the screens that use the token, and mark the fix PROVEN,
PARTIAL, REFUTED or BLOCKED. Only the user's allowlist exempts a colour; you never decide one is
intentional.

## 5. Ground truth, report and catalog

Run the pixel ground-truth check (COLLECT.md) through `verify --check truth`. Then R10 with
[REPORT.md](theme-parity/REPORT.md).

## Check

Beyond R9, **the run fails** when a fix line says PROVEN without its re-render output, a number in
the report did not come from the tool, or the repo changed during the run (render.md "After the last
render").

**Method** (R9) falls short when:
- `canary`: a canary is missing or lands in the wrong bucket, or the token canary's fix is not PROVEN;
  ground truth is off on more samples than its printed allowance (1 in 10), or could not run (no
  screenshots, under 10 samples);
- `coverage`: the theme switch did not take effect on a screen (`switch` problem), so that theme
  measured nothing; `measure` returns FAIL (undecided rows above 5%, or unparsed colours above 1%, past
  the printed allowance); `verify --check coverage` returns FAIL.

**Empty** (R9): never; the Survey marks an app with one theme not applicable.

A PARTIAL coverage run may report failures but never says the app passes. Without parallel work, render
one page at a time; a screen and theme is done when its rows are written, and `verify --check coverage`
says what is missing.
