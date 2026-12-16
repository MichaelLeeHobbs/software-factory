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

Read the package metadata, the command's own help, the docs, the tests and the current README. Run the tool where it is safe to, and keep the real output: the banner may show nothing else.

Write a fact sheet, `facts.md`, in your scratch folder, not the repo. One line per fact with its source (`path:line`, or the command and its output):

- what it is, what it runs on, its licence, where it is published;
- how to install it, and what a first success prints;
- every command, option and default;
- every claim in the current README, marked: true, contradicted by the code, or can't tell.

## 2. Ask what the code can't say

Ask one question at a time, only for what is still missing:

- What was going wrong that made you build this? Ask for one real incident.
- Who is it for, and what do they use today?
- Do you have real numbers? For each: where it comes from, whose use it measures, which dates, and what did not work.
- Each "can't tell" claim: what is true now?

Add the answers to the fact sheet, with the Dev as their source. No numbers is a fine answer.

Then offer three hooks written for this repo, from plain to funny, each two to five lines built on the pain they described. The Dev picks one. Don't pick for them.

## 3. Write it

Scale it to the project. A tool with a story and numbers gets every part below. A small library may need only the banner, the pitch, one code example, install and the licence. In this order:

1. **Banner**, with the facts: the name, what it is, what you get, and the best sourced number if there is one.
2. **One line on what it is**, directly under the title, when there is no banner. Facts come before the hook: a joke above them leaves a visitor not knowing what they are looking at.
3. **Hook**, the one the Dev picked.
4. **Pitch**: what it does in two or three sentences, with one concrete example.
5. **Link row** to the sections in view, in a README long enough to scroll.
6. **Proof**, before install: each number with its source, whose use and which dates, and at least one thing that didn't work if there is one. With no sourced numbers, leave the section out and tell the Dev you did.
7. **How it works**, as one table.
8. **Install**: the fewest steps that work, then what a first success looks like.
9. **Reference**, under a visible heading, in `<details>` blocks. Each `<summary>` says what is inside, such as "Every flag, with its default". Skip it if there is little to look up.

Don't add a quick-start block or a loop diagram by default. Both were tried under a judge, and neither raised the score.

In a rework, every fact in the old README stays, reworded or folded. List for the Dev each claim the code contradicts and what you changed it to. Ask about one whose right wording the code doesn't settle.

GitHub doesn't open a fold when a link points inside it. Link to the visible heading above the fold instead, and name the fold in the text.

## 4. Make the images

Copy the pair you need from this skill's `assets/` folder into the repo, in `docs/assets/` unless it already keeps images somewhere:

- the banner: [banner-light.svg](assets/banner-light.svg) and [banner-dark.svg](assets/banner-dark.svg);
- the number tiles, for three or four sourced numbers: [stats-light.svg](assets/stats-light.svg) and [stats-dark.svg](assets/stats-dark.svg).

Read [references/images.md](references/images.md) first: how to fill them in, serve each pair, write the alt text, and what npm does with them. Skip an image that would only repeat the text.

## 5. Check it

```
node ~/.claude/swf/bin/swf-readme.mjs check README.md
```

It prints one line per problem, with how to fix it, and exits 1 until none is left. It checks what is folded, the summaries, the order of proof and install, links into folds, and every image. It can't tell whether a sentence is true, so read the README against the fact sheet line by line yourself, and follow the install steps in an empty folder where that is safe.

Show the Dev the result, with the list of contradicted claims. On a public repo the next step makes it public, so wait for their yes.

## 6. Judge it once

1. Commit on a branch and push it.
2. Take the screenshots into your scratch folder. Use the file's page on that branch, where the README is on the first screen:

   ```
   node ~/.claude/swf/bin/swf-readme.mjs shots https://github.com/acme/app/blob/<branch>/README.md <scratch folder>/shots
   ```

   It needs Chrome, Edge or Chromium; `SWF_BROWSER` names another one. A private repo can't be opened signed out: there, take the same light and dark screenshots with the session's browser tools. With neither, tell the Dev the images weren't seen as GitHub shows them, and have the judge score the rest.
3. Look at the screenshots yourself, and fix anything broken before spending a judge on it.
4. Start one fresh agent that had no part in the writing, with the brief in [references/judge.md](references/judge.md).
5. Make one fix pass on what it found. A finding the fact sheet contradicts is refuted, not followed. Run the check again and push.

Then stop. One judge's score is noisy, so don't chase it with a second round. If the Dev wants to go further and has the `hill-climb` skill installed, offer that.

## 7. Hand it over

Open the change [with the verbs](../verbs/SKILL.md) if the Dev wants one. Tell them:

- the judge's scores, and what you fixed or refused and why;
- what you left out (proof, a chart, the reference) and why;
- every claim you changed because the code contradicts it;
- anything you couldn't check, such as the package page after the next publish.
