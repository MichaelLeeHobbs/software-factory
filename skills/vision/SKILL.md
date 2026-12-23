---
name: vision
description: >-
  Interview an app's owner and write the repo's vision (docs/vision.md) from their answers: what it is,
  what it is not, where it is going; or review it line by line. Started with /swf:vision, or by another
  session when the owner asked in their own words. NOT for one idea (swf:form-idea).
metadata:
  group: "Planning"
  summary: "Interview you for the repo's one-page vision, which every planning skill then reads"
---

# Write a repo's vision with its owner

`docs/vision.md` says in about one page what the app is, what it is not and where it is going. The planning skills read it before they decide anything ([references/reading.md](references/reading.md)). The owner is the person who decides the app's direction.

**The owner writes it.** Every line comes from an answer the owner gave in this interview. Never draft a line for them to approve, fill a gap from the code, or leave a placeholder. No owner here to answer (a headless run, a schedule): stop.

One repo, one page: other repos, apps and vendors are named in it, never described for them.

## 1. Start

**Started by another session?** Go on only when its prompt quotes the owner asking for this in their own words; a yes to an offer of it counts. Otherwise tell that session in one line that this needs the owner's own ask, and stop. Do section 2's reading, end the turn with one line saying the interview is ready here, and ask nothing until the owner writes in this session.

1. Run `node ~/.claude/swf/bin/swf-vision.mjs --repo <repo>`. `unreadable`: say why and stop.
2. **First question: who decides this app's direction?** When it isn't the person here, stop and say who should run `/swf:vision`.
3. When the repo is public, say before the interview that the page will be too.
4. Take the route the script's answer gives:
   - **A page:** a [review](#6-review-a-vision-that-exists).
   - **`none`:** the interview, sections 2 to 5.
   - **`none`, with a note naming an unmerged copy:** say so and ask whether to go on from it. Yes: review that copy as section 6 does, and in section 5 keep to the branch and open change it is already on. No: the interview.

## 2. Ground

Read the README, `CLAUDE.md`, any roadmap or decision records, and the [systems map](../form-idea/references/systems-map.md) if there is one. They supply questions ("the roadmap says the app drops phone orders next year; is that still true?"), never lines.

## 3. Interview

**One question per message, plain text, then end the turn.** No lettered options, no pick of yours, no question dialog: options steer. A message ends on its question, with no **Where we stand** block.

Ask until each part of the page can be written, in this order:

- **The app:** what it is, who it is for, its main goals, what it works with.
- **What it is not:** what people keep asking for that it should never do, who it isn't for, what another system does.
- **Direction:** where it is in one to two years, what it replaces or hands over, what the owner gives up to get there.

How you ask:

- **Push back on a vague answer.** "Modern and easy to use" settles nothing: ask what they would turn down because of it.
- **A line under What it is not or Direction settles a real choice.** Passes: "No separate admin screen for support staff; the order list does what they need." Fails: "Be modern and easy to use." **The app** only has to be true and in their words.
- **"Your pick" or "you decide" writes nothing.** Leave the line out and say so.
- **Their words and the docs disagree:** quote both and ask which is right.

## 4. Draft and cold read

1. Draft the page from the answers only, in the owner's words, in [the format](#the-page). Before you show it, trace each line to the answer it came from; one with none comes out. A part they gave nothing for is left out, heading included, and you say so.
2. Show the owner the whole page.
3. **Cold read:** a fresh subagent (the `review` job's pick), given only the page, names for each line under **What it is not** and **Direction** a choice it settles. A line with none goes back to the owner, one per message, to sharpen or drop.
4. Show what changed, and ask for their yes to the page.

## 5. Open the change

On the owner's yes:

1. Work in this session's own worktree of the repo: follow [home.md's worktree steps](../form-idea/references/home.md#work-where-its-links-open), reading `docs/vision-<YYYY-MM-DD>` for the idea's branch, `vision` for `idea-<slug>` and `/swf:vision` for `/swf:form-idea <slug>`. The branch is new, from `origin/<base>`. Going on from an unmerged copy: its own branch instead, and step 4 pushes to its open change, opening one only when it has none.
2. Write `docs/vision.md`, with today as **Last reviewed**.
3. Add one line to the repo's `CLAUDE.md` (or `AGENTS.md`, where that is the file it keeps), unless it is already there; a repo with neither gets a `CLAUDE.md` holding it:

   ```markdown
   Before choosing a direction, a scope or between two designs, read `docs/vision.md`.
   ```

4. Commit those files only, push, and open the change with the verbs (`open-change`, [swf:verbs](../verbs/SKILL.md)). It is docs only, so it gets no review agent: say so in it. Merging it is the owner's, the repo's usual way.
5. Run `node ~/.claude/swf/bin/swf-vision.mjs --repo <repo> --later`, so no session offers the interview again before the merge.

## 6. Review a vision that exists

Start from the page the script printed, the base branch's, or from the unmerged copy the owner chose to go on from. Ask section 1's first question as "Is <owner> still the one who decides, and is that you?". Then show the whole page and go line by line, one per message: keep, change or drop? Ground (section 2) supplies the question where the repo now says otherwise. At the end ask what is missing.

- **"Still right", to the whole page at any point:** only the **Last reviewed** date changes, and **Owner** when the answer to who decides did. No cold read; go to section 5.
- **A changed or new line** follows sections 3 and 4: the owner's words, and the cold read of what changed. Lines they kept stay word for word.

## The page

```markdown
# <App> vision

<!-- Written by the owner in /swf:vision; nothing else edits it. Agents: it chooses between options. It never adds work, overrides an agreed card or run brief, or stands in for a yes. If a line needs interpreting, or the request goes against one, ask. -->
Owner: <who> · Last reviewed: <YYYY-MM-DD>

## The app
What it is, who it is for, its main goals and what it works with (other repos, apps and vendors, by name), in a few sentences. Features and setup stay in the README.

## What it is not
A few short lines.

## Direction
Where it is going in one to two years, what it replaces or hands over, and the trade-offs the owner accepts.
```

## Check

Before the report, from live state: every line of the page traces to an answer in this conversation, or on a review to the page as it was; the change holds only `docs/vision.md` and the pointer line; after "still right", the page's diff is the date alone, or the date and **Owner** when who decides changed; the change is open and its branch pushed; no main checkout's branch was switched; `swf-vision.mjs` now prints `offer: no`. A failed item is reported as not done.

## Report

Under **Done**: the change as a link, what the owner left out ("your pick" lines included), and that sessions read the page once it merges. The merge is theirs, under **Waiting on you**.
