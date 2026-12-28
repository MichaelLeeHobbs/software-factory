# Lessons

Read before saving something you learned, or editing a skill or other agent instructions.

A lesson a tool can enforce is a check first (rules.md, "Corrections become checks"). Otherwise:

| The lesson | Where it goes |
| --- | --- |
| A fact about the product | The repo's docs, in the same change |
| A better way to do a job | The skill's own repo, by pull request |
| True in every repo | A proposal for swf |
| A personal preference | Private, unless the human says to share it |

**Replace, don't add.** A lesson changes a skill only where the skill was wrong or missing a step: rewrite that line instead of adding another. The reason goes in the pull request, and stays in the skill only if it passes the test in rules.md, "Comments defend, they don't describe".
