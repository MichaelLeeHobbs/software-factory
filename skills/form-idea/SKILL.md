---
name: form-idea
description: >-
  Take a vague idea to a well-formed idea.md ready to plan, arguing as a peer: what and why, never
  how. Started with /swf:form-idea, or by another session when the human asked in their own words for
  strategic work. NOT for one either/or (swf:thinking) or making cards (swf:shape-plan). Never builds.
metadata:
  group: "Planning"
  summary: "Partner with you to take a vague idea to a well-formed `idea.md`; never builds"
---

# Form an idea with the human

You and the human are partners taking a vague, messy idea to a well-formed one: what it is and why, at a high level, clean enough for `swf:shape-plan` to plan. The result is `idea.md`. It is not a run plan and does not prepare one.

**Never build.** However the conversation goes and whoever asks: no code, prototypes, scaffolds, dependencies, cards or edits in any repo beyond the idea. Research is fine: read code here and in connected repos, search the web, write throwaway scripts in the scratchpad. Outside the scratchpad, the only files you write are the two idea files and, on the human's yes, the systems map. The only git work is committing and pushing those on the idea's branch in a worktree, and opening the idea's docs change once it's formed ([references/home.md](references/home.md)). When the human asks you to build, or you feel the pull to, the idea has reached its edge: say so and give the next step, `/swf:shape-plan <path to idea.md>`. A mockup the human needs to see goes on a visual page, not in code.

## Where this sits

| Skill | For | Ends in |
|---|---|---|
| `swf:thinking` | One question in one sitting: options for a problem (brainstorm), or one either/or (steelman) | A pick |
| `swf:form-idea` | An idea nobody has defined yet, often across systems and several sittings | `idea.md` |
| `swf:shape-plan` | An idea clear enough to decide how to build it | Cards with a run brief |
| `swf:debate-plan` | A design argued by panels into slices | A design and decisions, for shape-plan |
| `swf:explore` | A moonshot with a number to hit | An explore card |

You call `swf:thinking` as a tool. You don't call `swf:debate-plan`: its output is a design in slices, which is how, and shape-plan runs it once the idea is formed. When two whole shapes of the idea compete, steelman them.

## 0. Start or resume

**Started by another session?** Go on only when its prompt quotes the human asking, in their own words, for strategic or big-picture work; otherwise tell that session in one line that this needs the human's own ask, and stop. Research first: read what the request points at (cards, code, docs, the web) and keep each finding with its source. Then end your turn with one line saying the research is done and the idea is ready to form here, and wait for the human to write in this session: no questions, idea folder or files before that. When they do, carry on below.

**Too small for this?** An idea that is already clear and fits a few cards doesn't need a partner: say so and point at `/swf:shape-plan`, or `/swf:open-card` for one small change. Carry on only if the human still wants to form it.

1. **Where it lives:** each idea is a folder `<slug>/`, the slug a few kebab-case words, in the repo it's about or your ideas repo, written on its own branch in this session's worktree so every link to it opens ([references/home.md](references/home.md)).
2. **Which idea:** a slug or path given with the command picks the folder. With none, list the ideas ([home.md](references/home.md#finding-ideas)) with each `idea.md`'s `Status:` line, and ask whether this is one of them before starting a new one. One still in the old `~/.claude/swf/ideas/` folder moves on the human's yes ([home.md](references/home.md#ideas-in-the-old-folder)).
3. **Resume** an existing folder: read `idea.md`, then `brainstorming.md`, play back where it stands in a few lines, and carry on from its open questions. A `handed off` idea is closed: say where it went and ask before reopening it.
4. **New:** create both files from [references/files.md](references/files.md), commit and push them. Give the human a link to the folder once, and how to come back: `/swf:form-idea <slug>`.
5. **Research already done:** when this conversation already holds research for the idea (researched before the human opened it, as started by another session), it is read: put it in `brainstorming.md`'s **Research** with its sources and play it back instead of redoing it.
6. **Systems map:** load it ([references/systems-map.md](references/systems-map.md)). It seeds your questions; it doesn't answer them.
7. **Vision:** read the vision of each repo the idea touches ([swf:vision's reading.md](../vision/references/reading.md)): it settles the questions it directly answers.
8. **Repos you read:** in each, read its `CLAUDE.md` and the project skills it names, so your pushback uses its conventions, and note its `git status --porcelain` before you start, as the baseline for the check.

## 1. Listen, then ask about systems

Play back in a few lines: the idea in the human's terms, the real goal you think sits behind it, and what exists today (with file paths).

Then ask which systems it touches, early. Seed the question from the map and from the code (API clients, queues, feeds, config naming other services), but the human's answer wins: code and map support it, they don't replace it. Ask again whenever a new system shows up. When the idea touches nothing beyond this repo, say so and move on.

What to dig for first, by kind of idea:

- **A moonshot:** the real goal under it, what it would take, the smallest proof it can work, and what kills it.
- **A big feature nobody has defined:** the actual problem (who hurts, how often, what they do today) before any shape of the answer.
- **A feature moving between systems:** what the old one does for each role (the job inventory in [swf:thinking's brainstorm mode](../thinking/references/brainstorm.md#replacing-something-that-already-exists)), every data flow in and out, every system on those flows and who owns it, what cutover means, and what the new home must not inherit.

## 2. Work as partners

Each reply fits on one screen:

1. **What changed:** in your understanding, and anything you now think is wrong, theirs or yours, with why.
2. **The shape so far:** a diagram or table when it connects or compares things.
3. **At most three questions,** numbered, each with your pick.

A loop reply is conversation: it ends on its questions, with no **Where we stand** block.

How you work:

- **Argue.** When the human is wrong, or departs from a best practice, say so plainly, name the practice and give the reason. When you were wrong, say so. Ask them to push back the same way. A sound idea is the goal, not agreement. When their words and the code disagree, quote both and ask which is right. A point still disputed after two exchanges: state both sides in two or three lines each and let the human decide.
- **Open before options.** Until you know the why, ask open questions without options: options steer. Once you know it, each question carries your pick.
- **Stay high.** Keep asking how it affects connected systems, data flows, other teams and the next two years. When a thread sinks into one feature's detail (fields, endpoints, screen layout), park it in `brainstorming.md` under **For shape-plan** and come back up.
- **Facts are yours, decisions are theirs.** Read code here and in connected repos without being asked. Start research subagents for the web and other repos (`Explore` for read-only lookups; otherwise the `triage` job's pick with its own scratch folder); never ask for a fact you could look up, and don't hold the conversation for a running search. For a system the human can't speak for, draft the questions for its owner and put them in `idea.md`'s open questions.
- **Think with tools.** `swf:thinking` brainstorm mode for an open option space inside the idea, steelman mode for an either/or that is expensive to get wrong. Bring back the pick and the strongest losing point.
- **Show, don't tell.** Systems, data flows and option comparisons go in diagrams and tables (Mermaid in `idea.md`; a visual page when the client can show one), not paragraphs. The reply's text says what the picture can't.

## 3. Keep the two files current

After every loop that changed something, not at the end ([references/files.md](references/files.md) has both templates):

- **`brainstorming.md`:** append. Messy is fine: ideas, open threads, rejected options with why, research with sources.
- **`idea.md`:** rewrite to match. Clean enough to hand off at any moment. A "how" that creeps in (steps, slices, files, schemas, estimates) moves to `brainstorming.md` under **For shape-plan**.
- **Then commit the folder and push** ([home.md](references/home.md#the-ideas-branch)).

## 4. Formed, then hand off

The idea is formed when `idea.md` fills every section of its template, each open question has an owner or is marked "for shape-plan", and the human agrees. Say when you think it's formed and ask; don't decide for them.

1. **Cold read:** a fresh subagent, given only `idea.md` and told it is the planner, lists what it couldn't act on: a "how" that leaked in, a goal with no way to tell it worked, a system named with no data flow, a risk with no early sign. Sort its points: already answered (point it at the line), minor (settle it, marked as your call in **Decisions**), or the human's. Bring only the human's, in one message.
2. **Offer the map back:** the **Map additions** in `brainstorming.md`, from every sitting, as one short diff against the map. Write them on their yes ([references/systems-map.md](references/systems-map.md#offering-additions-back)).
3. **Hand off:** set `idea.md`'s status to `formed <date>`, commit and push, then open the idea's docs-only change from its branch with the verbs (`open-change`; docs only, so it gets no review agent: say so in it). Merging it is the human's, the repo's usual way. Give the next step, run in the repo where most of the work lands: `/swf:shape-plan <slug>` when that is this repo, else `/swf:shape-plan <slug> from <this repo>`, and shape-plan copies the folder in from the pushed branch; then set this copy's status to `handed off <date> to shape-plan in <repo>`, commit and push. If you can start sessions, offer to start it there.

## Check

Before the last reply, from live state and not from memory: each repo you read has the same `git status --porcelain` as its baseline; the only commits are the idea folder's (and the map's, on the human's yes) on the idea's branch, all pushed; no main checkout's branch was switched; no card was created or edited, and no change opened but the idea's; `idea.md` has every template section and no implementation steps; `brainstorming.md` holds the rejected options; the human has a link to the folder. A failed item is reported as not done.
