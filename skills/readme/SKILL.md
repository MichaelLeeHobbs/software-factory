---
name: readme
description: >-
  Write or rework a repo's README from its code: sourced facts, a hook the Dev picks, a light and dark
  banner, one check and one judged fix pass. Use for "write a README", "redo this README",
  "add a README banner". NOT for a small README edit or other docs.
metadata:
  group: "Building"
  summary: "Write a README from the code, with a hook you pick and light and dark images"
---

# README

A README has two readers: someone deciding in ten seconds whether this is for them, and someone looking up a flag. Serve the first at the top and fold the reference away for the second.

Two rules hold throughout. **Never invent a number**: every number has a source the Dev gave or you ran. **Never fold away what a first-time reader needs**: what it is, why, and install stay in view.

## 1. Read the repo

Read the package metadata, the command's own help, the docs, the tests and the current README. Look in CLAUDE.md, the specs and the tests for rules about the README too, such as a fixed set of headings. Run the tool where it is safe to, and keep the real output: the banner may show nothing else.

Write a fact sheet, `facts.md`, in your scratch folder, not the repo. One line per fact with its source (`path:line`, or the command and its output):

- what it is, what it runs on, its licence, where it is published;
- how to install it, and what a first success prints;
- every command, option and default. For a long list, save the `--help` output and point at it;
- every claim in the current README, marked: true, contradicted by the code, or can't tell. In a large README, mark claims in groups if you like, but check each one holding a number, command, flag, version or path on its own, and list those you didn't check.

## 2. Ask what the code can't say

Ask one question at a time, only for what is still missing:

- What was going wrong that made you build this? Ask for one real incident.
- Who is it for, and what do they use today?
- Do you have real numbers? For each: where it comes from, whose use it measures, which dates, and what did not work.
- Each "can't tell" claim: what is true now?

Add the answers to the fact sheet, with the Dev as their source. No numbers is a fine answer.

Then offer three hooks written for this repo, from plain to funny, each two to five lines built on the pain they described. The Dev picks one. Don't pick for them.

## 3. Write it

Scale it to the project. A tool with a story and numbers gets every part below; a small library may need only the banner, pitch, install with one code example, and licence. In this order:

1. **Banner**, with the facts: the short name, what it is, what you get, and the best sourced number if there is one. It stands in for the title: put no heading above it.
2. **One line on what it is**, directly under the title, when there is no banner. Facts come before the hook, or a visitor meets a joke about something they don't know yet.
3. **Hook**, the one the Dev picked.
4. **Pitch**: what it does in two or three sentences, with one concrete example, and the full package name if it differs from the banner's (`@acme/app`).
5. **Link row** to the sections in view, in a README long enough to scroll.
6. **Proof**, before install: each number with its source, whose use and which dates, and at least one thing that didn't work if there is one. With no sourced numbers, leave the section out and tell the Dev you did.
7. **How it works**, as one table. If readers could mistake it for something else, add one line under it on what it isn't for.
8. **Install**: the fewest steps that work, then what a first success looks like. For a library that is the code example: one file that runs as printed, with a stand-in server if it needs one, and its real output. A feature the Dev wants near the top goes right after it, as its own visible section.
9. **Reference**, under a visible heading, in `<details>` folds. Each `<summary>` says what is inside, such as "Every flag, with its default". Skip it if there is little to look up. If there is a lot, give each topic a visible `###` heading, which also keeps old links working, with one or more folds under it.

Don't add a quick-start block on top of the install steps, or a loop diagram, by default: neither raised a judge's score.

In a rework, every fact in the old README stays, reworded or folded. Hype may go, and so may requirement or ticket numbers a reader can't look up. List for the Dev each claim the code contradicts and what you changed it to. Ask about one whose right wording the code doesn't settle. Before you rename or remove a heading, search the repo for links to it, the tool's own help text included.

GitHub doesn't open a fold when a link points inside it. Link to the visible heading above it, and name the fold in the text.

## 4. Make the images

Copy the pair you need from this skill's `assets/` folder into the repo, in `docs/assets/` unless it already keeps images somewhere:

- the banner: [banner-light.svg](assets/banner-light.svg) and [banner-dark.svg](assets/banner-dark.svg);
- the number tiles, for three or four sourced numbers: [stats-light.svg](assets/stats-light.svg) and [stats-dark.svg](assets/stats-dark.svg).

Read [references/images.md](references/images.md) first: how to fill them in, serve each pair, write the alt text, and what npm does with them. Skip an image that shows nothing faster than the text does.

## 5. Check it

```
node ~/.claude/swf/bin/swf-readme.mjs check README.md
```

It prints one line per problem, with how to fix it, and exits 1 until none is left. It can't tell whether a sentence is true, so read the README against the fact sheet line by line yourself. Where it is safe, follow the install steps in an empty folder, and run the code samples copied out of the finished README. Mark every cut in code or output with `…`, in the text and the banner.

Show the Dev the result, with the list of contradicted claims. On a public repo the next step makes it public, so wait for their yes.

## 6. Judge it once

1. Commit on a branch and push it by name, `git push -u origin <branch>`: one made from `origin/main` tracks main.
2. Take the screenshots into your scratch folder. Use the file's page at the full SHA you just pushed, since a branch page can still show the old commit right after a push:

   ```
   node ~/.claude/swf/bin/swf-readme.mjs shots https://github.com/acme/app/blob/<commit sha>/README.md <scratch folder>/shots
   ```

   It needs Chrome, Edge or Chromium; `SWF_BROWSER` names another one. It can't open a private repo: there, take the same light and dark screenshots with the session's browser tools. With neither, tell the Dev the images weren't seen as GitHub shows them, and have the judge score the rest.
3. Look at the screenshots yourself, and fix anything broken before spending a judge on it. The `folds-open` ones show inside the folds, for you only: keep them from the judge.
4. Start one fresh agent that had no part in the writing, with the brief in [references/judge.md](references/judge.md).
5. Make one fix pass on what it found. A finding the fact sheet contradicts is refuted, not followed. Run the check again and push.

Then stop. One judge's score is noisy, so don't chase it with a second round. If the Dev wants more and has the `hill-climb` skill, offer that.

## 7. Hand it over

Open the change [with the verbs](../verbs/SKILL.md) if the Dev wants one. Tell them:

- the judge's scores, and what you fixed or refused and why;
- what you left out (proof, a chart, the reference) and why;
- every claim you changed because the code contradicts it;
- anything you couldn't check, such as the package page after the next publish.
