---
name: plan-overview
description: >-
  Publish a plan's one-page overview as a private artifact, and keep it current at the same link. Use
  for "show me the plan on one page", "update the plan overview", "/plan-overview APP-123". NOT for
  swf's own pages (swf:publish-pages) or writing the plan (swf:shape-plan).
metadata:
  group: "Planning"
  summary: "Put a plan on one page at a link that stays current through planning and the build"
---

# Publish a plan's overview page

Judging whether a design is right is the human's slowest step. One page shows the whole design at a glance, so they open the detail only where something looks wrong. The page has one link for the plan's life: `shape-plan` and `debate-plan` update it at each round, `run-plan` as the build moves.

## Which plans

- Any plan that needs more than one card, from the first round where that is clear. A single-card plan only when the human asks.
- **Run directly on a filed epic** (`/swf:plan-overview <KEY>`): `read` it **with the verbs** ([swf:verbs](../verbs/SKILL.md)), its brief, its design comment and its children, and build the page from those. A brief that already has an **Overview:** link: republish to that one.

The session that runs the plan publishes, never a subagent or a panel member.

## When the session can't publish

Record no new link, say so in one line and carry on. It is not a failure.

- **It may not:** its brief forbids publishing, or it runs in a channel or a project ([why](../publish-pages/SKILL.md#rules)). Make no page, and leave one the plan already has as it is.
- **It has no Artifact tool** (not listed, and ToolSearch finds none). While planning, write the filled page to the [first publish](#first-publish)'s scratchpad path and give the human its absolute path. During a build, write nothing.

## Rounds

A round is a `shape-plan` reply or a `debate-plan` round that changed the plan. One that changed nothing republishes nothing. The page counts its own rounds: 1 at the first publish, one more at each round after.

- **The one-decision-per-message walk is one round.** Before its first question, republish with the status "decisions in progress"; when the walk ends or stops, republish with its answers, as the round.
- **Every publish moves the timestamp.** One that isn't a round (that first status, filing the cards, the build) leaves the round number alone.

## First publish

1. Load the `artifact-design` skill; the Artifact tool requires it.
2. Copy [assets/template.html](assets/template.html) from this skill's folder to `<scratchpad>/plan-overview/<slug>/index.html`, and fill it as [What each section holds](#what-each-section-holds) says.
3. Publish it with `icon: "map"`, a one-sentence `description` and no `url`.
4. Keep the link with the plan: in `shape-plan`'s draft until the cards are filed, then on the **Overview:** line of the [run brief](../shape-plan/references/run-brief.md#template). An epic with no run brief gets that line in its description.
5. Give the human the link once. After that, mention it only when there is something on it to look at.

## Republish to the same link

Change only the sections the round touched, plus the round, the status and the timestamp.

- **In the session that published it:** edit the same file and publish it again.
- **In a later session:** `read` the artifact at its link. The result holds the page inside the wrapper publishing adds, so save only the page itself, from its `<title>` through `</main>`, to the same scratchpad path as a first publish. A page you don't own reads as a summary: when the read's header says "writer", you may edit it, and the same cut comes from the saved file the header names. Edit your copy and publish it with `url` and no `icon`. The published page is the only source; no copy goes in the repo.
- **Refused because the page changed since you read it:** read it again, merge your change and publish.

### When this account can't update it

That is when the read of a page you don't own doesn't say "writer", a publish is refused for lack of access, or the page is gone. Rebuild it from the epic, or from the plan's draft before there is an epic, at round 1. Publish that without `url` and replace the link in the brief with `edit`. Say the link changed; the old page stays as it was.

## What each section holds

| Section | Holds |
| --- | --- |
| `summary` | What the plan is, in one paragraph. Chips: status, round, cards filed or not, slices, waves, new tables. The timestamp with its timezone, read from the clock |
| `premises` | Up to 5 lines of what the plan takes as given about the world: the real actors (who holds each job, what they may and must never do), the product direction, and what this replaces. Each is tagged `assumed`, `from the human (<date>)`, `from docs` or `from code`, every `assumed` line first. A claim about who does a job is never tagged `from code` alone ([why](../shape-plan/SKILL.md#1-listen-then-play-it-back)) |
| `why-now` | The reason, with real numbers |
| `how-it-works` | The mechanism as an inline SVG (load `artifact-diagramming` to draw it): what moves between which parts, new parts drawn as the key shows. One line: the key change |
| `assumptions` | The 3 to 5 choices the design rests on, the weakest first: the choice, what it rests on, what changes if it is wrong |
| `user-stories` | By role: what they do and why, and the permission it uses |
| `changes` | Area, today, new |
| `risks` | For each dependency: what happens when it hangs, fails and floods. Then the [pre-mortem](../shape-plan/SKILL.md#pre-mortem)'s reasons, three rows at most: the reason, and the plan change it made or the check with who runs it and when. Until it has run, one row says "Not run yet"; a size reason the human overruled says "Kept larger by the human (<date>)" |
| `data-security` | Each new table in one line, where sensitive data flows, and the risk score with what it rests on |
| `waves` | Each wave with its chip, and its slices |
| `rollout` | The steps in order |
| `decisions` | Decided, follow-up cards, not in this plan |
| `where-it-lives` | Repo, branch, paths, epic. Before filing, say the cards aren't filed yet |

- **Nothing is invented, and every number names its source:** a file, a query, a card, or the human.
- **No section is dropped.** One with nothing to say says so in a few words ("No new tables"); one the plan hasn't reached says "Not settled yet"; on a page built from an epic, one the epic doesn't cover (often the premises, assumptions, user stories or failure modes) says "Not recorded on the epic".
- **Slices:** before filing, each holds its own detail, collapsed (goal, files it owns, acceptance, needs). At filing, a link to its card replaces that detail, so the page and the card can't disagree. A plan kept in pushed files links to those files from the start.

## During the build

`run-plan` calls this with the brief's **Overview:** link when wave 1 starts, at each wave's end, when a stopped build goes on, and at close-out.

- **Chips:** `planned`, `building`, or `merged` (into the integration branch). Change the chip's class and its word together.
- **When wave 1 starts,** set it to `building` and the status to it.
- **At a wave's end,** set it to `merged`, the next wave to `building` and the status to that next wave. When the build stops there, the next wave stays `planned` until it goes on, and the status says what it waits on.
- **At close-out,** the status says the plan is built, with a link to each PR.
- **A plan change made during the run** updates the sections it touches in the next update.
- **It never stops a build.** One honest try, [the fallback](#when-this-account-cant-update-it) included; if the page still can't be updated, say so in one line and carry on.

## Rules

- The page is private; sharing it is the human's choice. The link sits on the card, so on a public tracker tell a human who wants to share the page that its link is already public.
- No secrets, credentials, customer data or real records on it, and no path on someone's machine. Describe the data; never sample it.
- Escape text taken from cards and code (`&`, `<`, `>`, and quotes inside an attribute).

## Check

After each publish, `read` the page (without the Artifact tool, the file you wrote) and confirm from it, not from memory:

- every section in the table above is there, in that order, with something in it;
- no `{{` is left, and no slice shows both its forms;
- the premises are 5 lines or fewer, each with its tag, and no `assumed` line comes after another kind;
- once the pre-mortem has run, it has three rows or fewer, each naming a plan change, a check with who runs it and when, or the human's choice to keep the larger plan;
- the timestamp moved, and the round too when this was one;
- the link in the draft or the brief is the link you published, if you published one.

A failed item is fixed and republished, or reported as not done.
