# The explore brief

Lives in the explore card's description, under `## Explore brief`. It is not a run brief and the card never gets `plan-ready`: what ships comes later, as distill cards. Fill it with the human before round 1; changing the bench or the target mid-run resets the baseline.

## Template

```markdown
## Explore brief

**Complaint:** the exact thing that hurts, in the human's words ("the app takes seconds to come back after the laptop sleeps").

**Ambition:** exploratory, be bold. (Or: minimal change.)

**Pushback:** the cost and risks the push-back step raised, and the scope cut that followed. "None: small ask" when skipped.

**Bench:** the command and what it measures, from the profile's `benches:` or written on the branch. It must reproduce the complaint, not a neighbour of it.

**Baseline:** the mean of 3 runs, and the noise floor (their spread).

**Target:** one number ("p95 under 300 ms", "payload down 80%").

**Budget:** weighted tokens (as `upkeep-spend.mjs` counts them) or wall-clock time, and a round cap. Started <UTC time with `Z`>, session <id> (blank until the budget is frozen). Stop at the target, the budget, or 3 rounds in a row with no gain.

**Guardrails:** what must still hold on the branch (named tests, behaviour the human named). Everything else may break on the way, except the floors below.

**Floors:** each secondary metric with its baseline and the worst value allowed ("memory: 210 MB, floor 220 MB"), "<metric>: not measured" with why, or "none: nothing to trade away".

**Data:** the profile's `seed data:` step, or "none needed". Seeded data on the branch only, never real records, unless the human confirmed the repo holds no personal or customer data (then say so here).

**Branch:** `explore-<key>-<slug>` (key lowercased, without `#`), never merged.

### Out of bounds
- What the run must not touch (a public API, a schema, another team's package), if anything.
```

## The opening line of every builder brief

> This is exploratory: be bold. Deleting code, rewriting a module or doing our own thing instead of the library are all fair game if the bench says it pays. The branch never merges; small PRs come later.

Use it only when **Ambition** says "exploratory, be bold". For "minimal change", say that instead.
