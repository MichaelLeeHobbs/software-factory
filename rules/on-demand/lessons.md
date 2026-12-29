# Lessons

Read before saving something you learned, or editing a skill or other agent instructions.

A lesson a tool can enforce is a check first (rules.md, "Corrections become checks"). Otherwise:

| The lesson | Where it goes |
| --- | --- |
| A fact about the product | The repo's docs, in the same change |
| A better way to do a job | The skill's own repo, by pull request |
| True in every repo, whoever owns it | A proposal for swf |
| A personal preference, or a note on this machine or current work | Private, unless the human says to share it |

**Replace, don't add.** A lesson changes a skill only where the skill was wrong (rewrite that line, never add another beside it) or missed a step (add the step, nothing else). The reason goes in the pull request, and stays in the skill only if it passes the test in rules.md, "Comments defend, they don't describe".

Before you review or trim a whole skill, or add one to a repo that has `.claude/skill-sizes.json`, read `swf:maintenance`'s `references/skill-growth.md`.
