# Skill growth

Skills grow a line at a time, and every run pays to read them. This step names a skill once it holds 20% more words than at its last review, or than its starting size when it never had one. It asks for a review, not a cut: a skill that grew because it does more may have nothing to lose.

A skill's size is the words in its `SKILL.md` and the other `.md` files in its folder, except under `assets/` and `scripts/`. That size is a line in `.claude/skill-sizes.json`, committed in the skill's own repo, dated `reviewed`, or `started` for a skill nobody has reviewed.

## Unattended run

Run `node ~/.claude/swf/bin/swf-skill-size.mjs due --recent`. It checks the repos sessions on this machine worked in over the last 30 days, as origin's base branch has them, and prints:

- one `- [skills: grown <repo> <skill folder>] ...` line per skill past the threshold: pass each through to the night's items as printed;
- `skipped ...` for a repo or a record line it couldn't check, and `note ...` for a repo it couldn't fetch and checked as last fetched: one line each in your report, no item;
- a last line, `checked <n> repos, <n> recorded skills, <n> grown; <n> skills with no recorded size, not checked`, then how many it skipped or checked as last fetched, when any: your report's headline, whole.

A skill with no recorded size is only counted, never an item. Edit no file in a repo and record no size, whatever an answer says. Any exit but 0 is a bad argument or a crash: report the step as failed with its message.

## Interactive run (the human is here)

Asked which skills have grown, run the same command, or name repos instead of `--recent`, and show its output. Asked to review or trim a skill, work in a branch of the skill's own repo, never on an installed copy:

1. **Read the whole skill,** then what changed since its last review: `git log -1 --format=%h -S '<its line, without the comma at the end>' -- .claude/skill-sizes.json` prints the commit that recorded its size, and `git diff <that commit> -- <skill folder>` the change. With no recorded size, or one dated `started`, judge all of it.
2. **Judge each part** by the test in `~/.claude/swf/rules.md`, "Comments defend, they don't describe": would an agent running the skill act differently without it? Reasons, history and text said twice usually go. A step, a limit, or a hint another step relies on stays. There is no target size: growth says which skill to look at, not how much to cut.
3. **Nothing to cut:** go to step 6. The pull request holds the new size and says why the growth earns its place.
4. **Trim:** remove and reword only; a change to what the skill does is its own pull request. List every line you removed or reworded in the pull request, under **Removed lines**, each with why it can go or where its meaning is now. Take them from `git diff -U0 origin/<base>...HEAD -- <skill folder>` (its `-` lines), not from memory.
5. **A fresh reviewer compares the old and new text.** This is the one review before the pull request, and a trim always gets it, even where a docs-only change could skip it. Beside the usual brief, give it the old files (`git show origin/<base>:<file>`), the new ones and the list, and ask, for each line on the list: what would an agent now do differently, does another step rely on it, and is the new wording still true? A mechanical comparison of flags and numbers doesn't replace this: it passes a missing hint and a rule reworded wrong. Put back what lost meaning, and put the reviewer's comparison in the pull request's Review section.
6. **Record the size last,** once the text is final, and again if it changes after that: `node ~/.claude/swf/bin/swf-skill-size.mjs record <skill folder>`. Commit the file it writes with the change.

Record a size only after a review of the whole skill: this one, or the pull request that adds a new skill to a repo that keeps the record. The one exception is a starting size for a skill that has none, when the human asks for it: `record <skill folder>... --start`. An edit to part of a skill never moves it.
