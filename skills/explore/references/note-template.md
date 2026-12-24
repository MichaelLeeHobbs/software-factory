# The findings note

`EXPLORE-FINDINGS.md` at the root of the explore branch, pushed. It is the reference every distill card points to, so a builder who never saw the run can find each win and reproduce its number. Keep it under about 1,000 words.

## Template

```markdown
# Explore findings: <KEY> <title>

**Complaint:** the human's words.
**Bench:** the command, and how to run it on seeded data.
**Baseline -> best:** 8.5 MB -> 1.2 MB (target 1.7 MB; noise floor 0.1 MB). Best confirmed by 3 reruns.
**Floors:** each secondary metric, baseline -> best, and its floor (memory 210 MB -> 214 MB, floor 220 MB); name any that wasn't measured.
**Budget:** what was set, what was spent, and why the run stopped (target, budget, plateau).

## Wins, ranked by gain against size
| # | Win | Gain | Commits | Size to ship | Risk |
| --- | --- | --- | --- | --- | --- |
| 1 | Drop the unused relations from the thread payload | -4.1 MB | abc1234 | S, one module | low |
| 2 | Paginate history on open | -2.3 MB | def5678, 0a1b2c3 | M, API and client | changes an endpoint |

## Dead ends
- What was tried and didn't pay, with the number, so nobody tries it again.

## What the run broke
- Guardrails or behaviour that broke on the branch and a distill card must not break.

## Distill cards
- One line per card filed, with key and the win numbers it carries. The bench is usually the first.
```
