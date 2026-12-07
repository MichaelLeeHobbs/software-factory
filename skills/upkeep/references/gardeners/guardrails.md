# guardrails

**Pick it for** "add guardrails to this repo", "set up knip", "check for copied code", "what does our lint miss", "stop floating promises", "lint for import cycles". **Not for** fixing what the tools report (that becomes cards, R12), routes or jobs production never reaches ([find-dead-code](../finders/find-dead-code.md)), one job written under different names ([find-reinvention](../finders/find-reinvention.md)), counting suppressions ([debt-ledger](../censuses/debt-ledger.md)), a rule for one ruled function (R12 step 1), or a repo in a language other than TypeScript or JavaScript.

Wires tools that already exist and cost no model tokens into one repo, as one PR that only adds to the lint, style and dead-code setup the repo already has: knip for dead code and import cycles, ESLint rules by defect class, stylelint rules, and jscpd for copied blocks. It ships no preset and no config package: what the repo set stays as it is (rules.md, "Assume it's deliberate").

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry) R2, R3, R6, R9's "a check that could not run has failed", and R12; it plants no R7 canaries, builds no tool and keeps no catalog. Unlike R1, it changes the target repo: on the owner's yes, one branch in a git worktree in the work folder, one PR opened with the verbs, merged only with the go-ahead swf:verbs "Merging" requires. The user's checkout is never touched. Its cost is the session's own reading and the tools' run time; it starts no worker and no model call.

## Prerequisites

- Run commands and write files; git; Node and the repo's own package manager.
- The repo's dependencies install from its lockfile with a frozen install (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --immutable`). Ask before the first install (R2).
- A pushable remote and the profile's host adapter (Step 0 in swf:verbs), for the PR.

## Defect classes and recipes

"Covered" means the resolved config already reports the class; "decided" means the repo or what it extends set it another way (a rule turned off, an option that allows it, another tool for the same job), which is a question for the owner, never a change.

| Class | Tool and rules | Covered or decided when | Needs |
|---|---|---|---|
| dead code | knip (files, exports, dependencies) | a knip config or script, or another dead-code tool (`ts-prune`, `unimported`, `depcheck`, `ts-unused-exports`) | dev dependency `knip` |
| import cycles | knip's `cycles` type (`"rules": {"cycles": "error"}`, run as `knip --cycles`); `import-x/no-cycle` or `import/no-cycle` only when the resolved config already loads that plugin and its resolver | either rule set, or a cycle tool (`madge`, `dpdm`) | knip |
| swallowed errors | `no-empty` (catch blocks: `allowEmptyCatch` false), `preserve-caught-error` (ESLint 9.35 and later), `@typescript-eslint/no-unused-vars` with `caughtErrors: "all"` | each rule set | ESLint; typescript-eslint for the last |
| floating promises | `@typescript-eslint/no-floating-promises`, `@typescript-eslint/no-misused-promises` | set | typed linting (below) |
| complexity | `complexity` (20, its default), `max-depth` (4, its default) | set | ESLint |
| `any` | `@typescript-eslint/no-explicit-any` | set | typescript-eslint |
| suppression comments | `@eslint-community/eslint-comments/require-description`, `no-unlimited-disable` | set | dev dependency `@eslint-community/eslint-plugin-eslint-comments` |
| CSS overrides and depth | stylelint `declaration-no-important`, `selector-max-id` (0), `selector-max-specificity` (`0,4,0`), `max-nesting-depth` (3), `no-duplicate-selectors`, `declaration-block-no-duplicate-properties` | set; no stylelint config at all is decided (the repo hasn't chosen to lint CSS) | stylelint |
| copied blocks | jscpd | a jscpd config or script, or another copy detector | dev dependency `jscpd` |

Use a rule only when the installed version has it (`eslint --rule '{"<id>":"error"}'` on one file runs without a config error); never bump a tool to get one. A rule the repo's version lacks is listed in the report as not available. ESLint's `linterOptions.reportUnusedDisableDirectives` is not a recipe: it always has a value, so raising it changes a setting, and its reports can't be suppressed.

**Typed linting.** The floating-promise rules, and any rule whose docs say it needs type information, fail to load unless the parser reads the TypeScript project. When the resolved config has no `parserOptions.projectService` or `parserOptions.project`, turning it on changes how the repo parses and slows lint: a decided item, so ask.

## Where an addition goes

Add a key only when it is absent from the resolved config of every file it applies to, and from every config file the repo and its shared configs hold (an `off` for one folder counts as present: the repo decided). Then nothing the repo set can be overridden, wherever the addition sits.

- **ESLint flat config** (`eslint.config.*`): append one config object to the exported array, with `files` covering the files the rules apply to, and only `plugins`, `rules` and `settings` keys. Register only plugins the resolved config doesn't list (`--print-config` shows `plugins`): ESLint refuses a plugin defined twice, and a rule from a plugin the shared config already brings goes in by that plugin's existing name. When the array is wrapped (`defineConfig(...)`, `tseslint.config(...)`), add the object as the last argument.
- **ESLint legacy config** (`.eslintrc*`, `eslintConfig` in `package.json`; ESLint 9 and older, since ESLint 10 has no legacy config): add rules to the top-level `rules` of the repo's own file, and a plugin to `plugins` only when the resolved config doesn't load it. Never touch `extends` or `overrides`.
- **stylelint:** add rules to the `rules` of the repo's own config. With none, on the owner's yes, a new config holding only the recipe's rules and no `extends`.
- **knip:** a `knip.json` holding only what knip needs to find the entry files (`entry`, `project`, workspaces) and `"rules": {"cycles": "error"}`; nothing that ignores findings. knip reports a dev dependency no script uses, so add the scripts first.
- **jscpd:** a `.jscpd.json` with `gitignore: true`, build output and test fixtures in `ignore`, and `reporters: ["console"]`.
- **Scripts and the gate:** name new scripts the way the repo names its others (`lint:dead`, `lint:copies`). Never edit an existing script or CI step: a tool joins the gate as a new step after the repo's lint step in its CI config, or as a script the repo's aggregate command already picks up by pattern (`run-s lint:*`).

A shared config the repo extends: when the owner's organisation maintains it (a workspace package, or a package published from a repo under the same host owner), the rule belongs there (rules.md, "Corrections become checks"). That is another repo: draft the change and ask before filing it, and add nothing locally for that class. A third-party shared config (a public preset) is the repo's choice: add locally as above.

## How each addition lands

The gate's result must not change (step 7). A class with no findings today goes straight into the gate at `error`. A class with findings lands through the baseline the repo already uses for that tool (an `eslint-suppressions.json`, `stylelint-suppressions.json` or jscpd baseline, betterer, a `--max-warnings` count), as that tool's docs say. Where the repo has none, ask, with this default:

- **ESLint, stylelint and jscpd: in the gate, today's findings in the tool's own baseline file.** `eslint --suppress-rule <id>` once per added rule (never `--suppress-all`), at the default location so the gate command needn't change; `stylelint --suppress=<rule>` once per added rule; `jscpd --baseline .jscpd-baseline.json --update-baseline`, with the gate script running `jscpd --baseline .jscpd-baseline.json --fail-on-new-clones`. Each file holds counts or fingerprints, so a new finding fails from the day the PR merges and the old ones stay counted in a committed file.
- **knip: outside the gate.** Its script only; its findings become cards (step 9), and a later PR puts it in the gate once they are fixed. knip has no counted baseline: its ignores hide every future finding in a path, and freezing one export needs a tag in source, which is an inline disable by another name.

Added rules land at `error`: ESLint and stylelint suppress only errors, and a `warn` would change the count in a repo that gates on `--max-warnings`. The PR body tells the team how each baseline behaves: fixing a suppressed ESLint violation fails lint (exit 2) until someone runs `eslint --prune-suppressions`; stylelint and jscpd keep stale entries without failing, so rerun their update command when a card's findings are fixed.

## Steps

1. **Scope** (Scope first). The unit is the repo, since a root config reaches every package. Ask which classes (default: all), what they already know (known dead files or copies: the run fails if a tool misses one), and for the yes to a frozen install and to trial runs of the candidate tools in the work folder.
2. **Pin** (R6): a git worktree at the recorded commit in the work folder, on a new branch; frozen install there.
3. **Read the setup.** List every lint, style, dead-code and copy-detection config file, what each extends (package and installed version), the package scripts, and the commands the repo's CI gate runs. Resolve the effective config with `eslint --print-config <file>` and `stylelint --print-config <file>` for one file per language and per folder that has its own config entry, and save each. Record the baselines the repo already uses. Run each gate command and record its exit code and its error and warning counts: the result that must not change.
4. **Measure.** For each class the resolved config doesn't cover, count today's findings without editing anything: `eslint --rule '<json>' -f json .` per rule, and each candidate tool's own run (versions picked per `~/.claude/swf/on-demand/deps.md`, installed in the work folder only). Build the coverage table: class; covered by (rule and file), decided (how), or absent; today's count.
5. **Ask once.** Show the coverage table and the plan: per absent class, the recipe, where it goes, how it lands, and its count; each new dev dependency and its version; every file the PR will change, by name. List each decided item as a question whose default is "leave it", and each class with findings and no baseline as the question above. The owner's yes may drop any item.
6. **Build** in the worktree: add the dev dependencies with the repo's package manager at the exact versions shown, then the config entries and scripts, then each landing. Read the lockfile diff: it may only add packages.
7. **Prove**, keeping the output for the PR:
   - each gate command's exit code and counts equal step 3's;
   - `--print-config` for every saved file, diffed against step 3: keys and plugins added, none changed or removed;
   - each added rule reports a violation planted in the worktree (then removed): a rule that can't see one guards nothing, so it comes out of the PR and goes in the report;
   - each gated tool exits 0, and a tool outside the gate reports exactly step 4's findings;
   - the diff touches only the files step 5 named, adds no inline disable, and removes no line except where a bracket or a trailing comma had to move;
   - lint time before and after.
8. **Open the change:** the pre-PR review (rules.md), Step 0 in swf:verbs, push the branch, then `open-change` with the report as its body. Tie a card only if the owner names one.
9. **Cards** (R12): offer one card per tool left outside the gate, its findings as a checklist, and one per class whose findings went into a baseline; file only on the owner's yes.

## Recipe proof

A recipe is proven for real repos only when a run's step 7 passes on one; until then the report calls it **unproven** and shows what step 7 showed. When a run proves one, say so in the report and offer a card on the factory's repo to update this table. All recipes were trialled on a throwaway repo that lints through a shared config package treated as third-party (2026-12-07, ESLint 9 flat config; stylelint 18, knip 6, jscpd 5): every step 7 check passed, and `import-x/no-cycle` with the TypeScript resolver missed a two-file cycle that knip's `cycles` reported, which is why knip owns that class.

| Recipe | Real-repo status |
|---|---|
| knip (dead code) | trialled: 37 of 40 dead items found, no live item called dead |
| knip (cycles), ESLint classes, stylelint, jscpd | unproven |

## Report (the PR body)

The coverage table before and after; per added class: the rules or tool, the file and place it went, today's count and how it landed; the decided items and the owner's answer to each; step 7's results; lint time before and after; how each baseline behaves (above); each recipe's proof status; cards filed.

## Check

The run fails when a gate command's result changed, a resolved config shows a changed or removed key, the lockfile changed beyond added packages, the diff touches a file the approval didn't name or adds an inline disable, an added rule didn't report its planted violation and stayed in the PR, a known item from step 1 is missing from a tool's output, or a step 7 check could not run.

## Run record

After step 8, append one line to the ledger as optimize-comments' [RUN-RECORD.md](optimize-comments/RUN-RECORD.md#run-record) shows, with `skill` `guardrails`, `scope` `.`, `metric` and `value` null, `comparable` `mode=full`, and `report` null.
