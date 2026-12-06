# Software factory

A Claude Code plugin that runs software work as one process, from a rough idea to a verified change in production, with Claude sessions doing the steps and a human deciding at the gates.

It packages three things:

- **Skills** for each step of the flow below, called as `swf:<skill>`.
- **Shared rules** ([rules/rules.md](rules/rules.md), plus [rules/windows.md](rules/windows.md) on Windows) that every session and every subagent follows: reuse before you write, comments that defend rather than describe, corrections that become checks, one fresh-context review before each PR, what to do with leftovers, and a few more.
- **Adapters** for where the work lives. Trackers: Jira and GitHub issues. Hosts: Bitbucket and GitHub. Skills call adapter verbs (create a card, open a PR, wait for CI); a short profile in each repo's `CLAUDE.md` picks the adapters and says how to verify a change, where safe seed data comes from and which benchmarks exist. See [docs/profile.md](docs/profile.md).

The repo is private and shared by invite.

## The flow

```
capture → shape (idea → formed → plan) / intake → triage → pick → build → review → merge/deploy → verify → learn → back to capture
```

- **capture:** write the idea down before it's lost.
- **shape:** work an idea into a plan with the human, in short loops, with an agent debate when the design needs one. Work that arrives from elsewhere (a bug report, a teammate's card) comes in through **intake** instead.
- **triage:** is this card still valid, what is it really about, how big is it.
- **pick:** find the next card worth doing.
- **build:** run the plan wave by wave with parallel subagents; slow-CI repos batch several cards into one PR.
- **review:** one fresh-context adversarial review of the diff before the PR.
- **merge/deploy:** land the PR, by the repo's own route.
- **verify:** check live state (PR, main, pipeline, deploy, card) against what the work set out to do.
- **learn:** turn corrections into checks and repeated failures into rules (with [antibody](https://github.com/MichaelLeeHobbs/antibody)).

A **manager** session conducts across all stages: it starts working sessions, catches their reports, verifies them and holds the questions for the human in one short digest.

## Status

Built in waves, each tracked as a GitHub issue in this repo:

| Wave | What | State |
|---|---|---|
| 0 | Quick wins | done |
| 1 | Skeleton: manifests, `rules.md`, `windows.md`, profile spec, install script | done |
| 2 | Tracker and host adapters, one shared Bitbucket CI waiter | planned |
| 3 | Core skills rewritten to the adapter verbs | planned |
| 4 | Conductor: managers, sweeps, nightly maintenance, scheduled tasks | planned |
| 5 | Cutover from the old setup | planned |
| 6 | Prove it: a fresh install and one real card per path | planned |

Until wave 3 the plugin carries rules and docs, but no skills yet.

## Install (by invite)

You need Claude Code, Node 22 or later, git, and access to this repo.

1. **Accept the invite.** You'll get a GitHub collaborator invite to `MichaelLeeHobbs/software-factory`. Accept it, and make sure git can reach private GitHub repos on your machine (for example `gh auth login`, then `gh auth setup-git`).
2. **Add the marketplace and the plugin.** In Claude Code:

   ```
   /plugin marketplace add MichaelLeeHobbs/software-factory
   /plugin install swf@software-factory
   ```

   To update, run `/plugin marketplace update software-factory`. If you turn on auto-update for this marketplace (in `/plugin`, under Marketplaces), background updates of a private repo also need a GitHub token in `GITHUB_TOKEN` or `GH_TOKEN`.
3. **Install the shared files.** Run the install script from the marketplace copy Claude Code just cloned. macOS, Linux or Git Bash:

   ```sh
   node ~/.claude/plugins/marketplaces/software-factory/scripts/install.mjs
   ```

   PowerShell:

   ```powershell
   node "$HOME\.claude\plugins\marketplaces\software-factory\scripts\install.mjs"
   ```

   It copies `rules.md` (and `windows.md` on Windows) into `~/.claude/swf/`. A plugin update doesn't refresh those copies, so rerun the script after every update; it's idempotent. If you edit an installed file, the script keeps your copy, writes the new version beside it as `<file>.new`, says so and exits 3; `--force` replaces it after saving yours as `<file>.bak-<time>`.
4. **Import the rules** in your global `~/.claude/CLAUDE.md`:

   ```
   @~/.claude/swf/rules.md
   @~/.claude/swf/windows.md
   ```

   (Leave out the second line if you're not on Windows.)
5. **Add a profile to each repo** you want the factory to work in: a `## Factory profile` block in its `CLAUDE.md` naming the tracker and host. The format and examples are in [docs/profile.md](docs/profile.md). A factory skill that finds no profile stops and offers to add it.

## Layout

```
.claude-plugin/   marketplace.json and plugin.json
rules/            rules.md and windows.md, installed to ~/.claude/swf/
docs/             the profile spec
scripts/          install.mjs
bin/              helper scripts, installed to ~/.claude/swf/bin/ (from wave 2; top-level files only)
test/             node:test tests (npm test)
```
