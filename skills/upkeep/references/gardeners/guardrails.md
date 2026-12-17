# guardrails

**Pick it for** "add guardrails to this repo", "set up knip", "check for copied code", "what does our lint miss", "stop floating promises", "lint for import cycles". **Not for** fixing what the tools report (that becomes cards, R12), whether code that something references ever runs (no tool can decide it), one job written under different names ([find-reinvention](../finders/find-reinvention.md)), counting suppressions ([debt-ledger](../censuses/debt-ledger.md)), a rule for one ruled function (R12 step 1), or a repo in a language other than TypeScript or JavaScript.

Wires tools that already exist and cost no model tokens into one repo, as one PR that only adds to the lint, style and dead-code setup the repo already has: knip for dead code and import cycles, ESLint rules by defect class, stylelint rules, and jscpd for copied blocks. It ships no preset and no config package: what the repo set stays as it is (rules.md, "Assume it's deliberate").

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry) R2, R3, R6, R9's "a condition that could not be checked counts as holding", and R12; it plants no R7 canaries and builds no tool. Unlike R1's default, it changes the target repo: on the owner's yes, one branch, worked only by R1's branch agent, one PR opened with the verbs, merged only with the go-ahead swf:verbs "Merging" requires. The ledger home (LEDGER.md "Where") gets only what R1 allows: the ledger line and `settled.jsonl` in `clean-code/guardrails/`, each appended with `upkeep-append.mjs`, uncommitted. Its cost is the reading by the session and the branch agent, the tools' run time and the pre-PR review; it starts no other worker or model call.

## Prerequisites

- Run commands and write files; git; Node and the repo's own package manager.
- The repo's dependencies install from its lockfile with a frozen install (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --immutable`). Ask before the first install (R2).
- A pushable remote and the profile's host adapter (Step 0 in swf:verbs), for the PR.

## Defect classes and recipes

"Covered" means the resolved config already reports the class. "Decided" means the repo or what it extends set it another way: a rule turned off, a present rule with options that allow it, another tool for the same job, or no tool of that kind at all. A decided item is a question for the owner whose default is "leave it", never a change.

| Class | Tool and rules | Covered or decided when | Needs |
|---|---|---|---|
| dead code | knip (files, exports, dependencies), script `knip` | a knip config or script, or another dead-code tool (`ts-prune`, `unimported`, `depcheck`, `ts-unused-exports`) | dev dependency `knip` |
| import cycles | knip's `cycles` type, script `knip --cycles` with `"rules": {"cycles": "error"}` in `knip.json` (cycles are off in a plain `knip` run, and `warn` by default); or `import-x/no-cycle` / `import/no-cycle` only when the resolved config already loads that plugin and its resolver | either rule present, or a cycle tool (`madge`, `dpdm`, or dependency-cruiser with a rule on `circular: true`) | knip |
| swallowed errors | `no-empty` (flags empty catch blocks unless `allowEmptyCatch`), `preserve-caught-error` (ESLint 9.35 and later) | either rule present | ESLint |
| floating promises | `@typescript-eslint/no-floating-promises`, `@typescript-eslint/no-misused-promises` | either rule present; untyped lint (below) | typed linting |
| complexity | `complexity` (20, its default), `max-depth` (4, its default) | either rule present | ESLint |
| `any` | `@typescript-eslint/no-explicit-any` | present | typescript-eslint |
| suppression comments | `@eslint-community/eslint-comments/require-description`, `@eslint-community/eslint-comments/no-unlimited-disable` | either rule present | dev dependency `@eslint-community/eslint-plugin-eslint-comments` |
| CSS overrides and depth | stylelint `declaration-no-important`, `selector-max-id` (0), `selector-max-specificity` (`0,4,0`), `max-nesting-depth` (3), `no-duplicate-selectors`, `declaration-block-no-duplicate-properties` | each rule present; no stylelint config at all | stylelint |
| tests that assert nothing | `vitest/expect-expect`, `vitest/valid-expect`, `vitest/no-conditional-expect`, or the same names under `jest/`, scoped to the repo's test files ([why these](../../../write-tests/SKILL.md#what-lint-should-catch)) | any of the rules present; no Vitest or Jest | dev dependency `@vitest/eslint-plugin` or `eslint-plugin-jest` |
| copied blocks | jscpd, script `jscpd <source folders>` | a jscpd config or script, or another copy detector | dev dependency `jscpd` |

For the ESLint classes, a repo with no ESLint, or one that lints JavaScript with another tool (Biome, oxlint), is decided: add no ESLint beside it.

Use a rule only when the installed version has it (`eslint --rule '{"<id>":"error"}'` on one file runs without a config error); never bump a tool to get one. A rule the repo's version lacks is listed in the report as not available. ESLint's `linterOptions.reportUnusedDisableDirectives` is not a recipe: it always has a value, so raising it changes a setting, and its reports can't be suppressed.

**Typed linting.** The floating-promise rules, and any rule whose docs say it needs type information, fail to load unless the parser reads the TypeScript project. When the resolved config has no `parserOptions.projectService` or `parserOptions.project`, turning it on changes how the repo parses and slows lint: a decided item.

**The command that proves each recipe** (step 7) runs on a violation planted in the branch agent's worktree and removed after: `eslint <planted file>` reports the rule; `stylelint <planted file>` reports the rule; the jscpd gate script exits 1 on a planted copy of an existing block; `knip` reports a planted unused export; `knip --cycles` exits 1 on a planted two-file cycle.

## Where an addition goes

The unit of "absent" is the rule id, plugin name or tool. Add one only when it is absent from the resolved config of every file it applies to, and from every config file the repo and its shared configs hold. An `off` for one folder, or any options on a present rule, counts as present: the repo decided, and appending the rule with other options would replace the repo's. Then nothing the repo set can be overridden, wherever the addition sits.

- **ESLint flat config** (`eslint.config.*`): append one config object to the exported array, with only `plugins` and `rules` keys and `files` listing only JavaScript and TypeScript extensions (a bare `**/*` also matches virtual files such as code blocks in Markdown). Register only plugins that no saved `--print-config` lists (step 3 saves one per glob with its own entry, so a plugin scoped to `.ts` files is seen): ESLint refuses a plugin defined twice, and a rule from a plugin the shared config already brings goes in by that plugin's existing name, scoped to the files where it is registered. When the array is wrapped (`defineConfig(...)`, `tseslint.config(...)`), add the object as the last argument.
- **ESLint legacy config** (`.eslintrc*`, `eslintConfig` in `package.json`; ESLint 9 and older, since ESLint 10 has no legacy config): append one entry at the end of the repo's own `overrides`, with `files` scoped to where each rule's plugin is loaded (typescript-eslint is often loaded only in a `*.ts` override); a plugin goes in that entry's `plugins` only when no resolved config loads it. Never edit `extends`, existing `overrides` entries or top-level keys. A nested config with `root: true` doesn't inherit the root's: treat it as its own config file, named in the approval.
- **stylelint:** add rules to the `rules` of the repo's own config. With none, on the owner's yes, a new config holding only the recipe's rules and no `extends`, for plain `.css`; SCSS, Less or CSS-in-JS also needs a `customSyntax` package, a further dependency named in the ask.
- **knip:** a `knip.json` holding only what knip needs to find the entry files (`entry`, `project`, workspaces) and `"rules": {"cycles": "error"}`; nothing that ignores findings. knip reports a dev dependency no script uses, so add the scripts first.
- **jscpd:** a `.jscpd.json` with build output and test fixtures in `ignore` and `reporters: ["console"]`.
- **Scripts and the gate:** two knip scripts (`knip` for dead code and `knip --cycles` for cycles: one run never reports both), one jscpd script, named the way the repo names its others (`lint:dead`, `lint:cycles`, `lint:copies`). Never edit an existing script or CI step: a tool joins the gate as a new step after the repo's lint step in its CI config, or as a script the repo's aggregate command already picks up by pattern (`run-s lint:*`).

A shared config the repo extends: a workspace package in this repo gets the rule in this PR, with each consumer's findings landed as below. One the owner's organisation publishes from another repo is where the rule belongs (rules.md, "Corrections become checks"): that is another repo, so draft the change and ask before filing it, and add nothing locally for that class. A third-party shared config (a public preset) is the repo's choice: add locally as above.

## How each addition lands

The gate's result must not change (step 7). A class with no findings today goes straight into the gate at `error`. A class with findings lands through the suppression or baseline file the repo already uses for that tool (`eslint-suppressions.json`, `stylelint-suppressions.json`, a jscpd baseline, betterer), as that tool's docs say. A repo that gates on `--max-warnings` still lands through the tool's file, since rules land at `error`. Where the repo has none, ask, with this default:

- **ESLint, stylelint and jscpd: in the gate, today's findings in the tool's own baseline file.** `eslint --suppress-rule <id>` once per added rule (never `--suppress-all`); `stylelint --suppress=<rule>` once per added rule; `jscpd <source folders> --baseline .jscpd-baseline.json --update-baseline`, with the gate script running `jscpd <source folders> --baseline .jscpd-baseline.json --fail-on-new-clones=0`. These flags are in `jscpd --help` from 5.1.1 on, not in its README; an installed jscpd older than 5.1.1 makes the class a decided item. Keep `=0`, or the folders before the flag: `--fail-on-new-clones` takes an optional count, so a folder written after it is read as the count and jscpd exits 2. Each file holds counts or fingerprints, so a new finding fails from the day the PR merges and the old ones stay counted in a committed file.
- **knip: outside the gate.** Its scripts only; its findings become cards (step 9), and a later PR puts each script in the gate once its findings are fixed. knip has no counted baseline: its ignores hide every future finding in a path, and freezing one export needs a tag in source, which is an inline disable by another name.

The suppression files are read from the working directory: run each suppress command from the directory, and with the file arguments, of each gate command that lints (one per package when the gate lints package by package), so each file lands where that command reads it. An installed ESLint older than 9.24 or stylelint older than 16.25 has no suppression file: that class is a decided item, never a bump.

Added rules land at `error`: ESLint and stylelint suppress only errors. The PR body tells the team how each baseline behaves: fixing a suppressed ESLint violation fails lint (exit 2) until someone runs `eslint --prune-suppressions`; stylelint's suppressions print an experimental-feature warning on every run, and stylelint and jscpd keep stale entries without failing, so rerun their update command when a card's findings are fixed. debt-ledger trends all three files ([BASELINES.md](../censuses/debt-ledger/BASELINES.md)).

## Steps

1. **Scope** (Scope first). The unit is the repo, since a root config reaches every package. Ask which classes (default: all), what they already know (known dead files or copies: the run fails if a tool misses one), and for the yes to a frozen install and to installing the candidate tools in the branch agent's worktree to measure them.
2. **Pin** (R6): start R1's branch agent on a new branch at the recorded commit, briefed with this file. Steps 3, 4, 6 and 7 are its work, in its worktree: it runs the frozen install, does steps 3 and 4, reports the coverage table and its counts, and leaves step 4's changes uncommitted, so the harness keeps its worktree. Read `clean-code/guardrails/settled.jsonl` in the ledger home if it exists: an item the owner settled before isn't asked again. A run that ends without a PR discards them with R1's clean-up.
3. **Read the setup.** List every lint, style, dead-code and copy-detection config file, what each extends (package and installed version), the package scripts, and the lint, style, dead-code and copy-detection commands the repo's CI gate runs (only those: never tests, builds or anything that starts the app, R3). Resolve the effective config with `eslint --print-config <file>` and `stylelint --print-config <file>` for one file per language and per glob that has its own config entry, and save each. Record the suppression and baseline files the repo already uses. Run each of those gate commands and record its exit code and its error and warning counts: the result that must not change.
4. **Measure** in the branch agent's worktree, where nothing is pushed: install the candidate tools (versions picked per `~/.claude/swf/on-demand/deps.md`), write the planned config entries, and count today's findings per rule and per tool with them (`eslint -f json`, `stylelint -f json`, `knip`, `knip --cycles`, jscpd). Build the coverage table: class; covered by (rule and file), decided (how), or absent; today's count.
5. **Ask once.** Show the coverage table and the plan: per absent class, the recipe, where it goes, how it lands, and its count; each new dev dependency and its version; and every file the PR will change, by name. List each decided item as a question whose default is "leave it", and each class with findings and no baseline as the question above. The owner's yes may drop any item.
6. **Build**, by SendMessage to the branch agent with the owner's answers: drop what the owner dropped, add the dev dependencies with the repo's package manager in the repo's own version style (exact when `.npmrc` sets `save-exact` or the manifest pins, else its range prefix), then the config entries and scripts, then each landing.
7. **Prove**, keeping the output for the PR:
   - each step 3 gate command's exit code and counts equal step 3's;
   - `--print-config` for every saved file, diffed against step 3: rules and plugins added, none changed or removed;
   - each recipe's proof command (above) reports its planted violation: a rule that can't see one guards nothing, so it comes out of the PR and goes in the report;
   - each gated tool exits 0, and a tool outside the gate reports exactly step 4's findings;
   - the lockfile changes no existing package's resolved version;
   - the diff touches only the files step 5 named, adds no inline disable, and outside the lockfile removes no line except where a bracket or a trailing comma had to move;
   - lint time before and after.
8. **Open the change:** the branch agent commits once step 7 passes; the pre-PR review (rules.md), its fixes made by the branch agent; Step 0 in swf:verbs, push the branch, then `open-change` with the report as its body. Tie a card only if the owner names one.
9. **Cards and settled items** (R12): offer one card per knip script left outside the gate, its findings as a checklist, and one per class whose findings went into a baseline; file only on the owner's yes. Write one `settled.jsonl` line (R12 step 4) per decided item the owner answered, with `reason` holding the answer.

## Recipe proof

A recipe is proven for real repos only when a run's step 7 passes on one; until then the report calls it **unproven** and shows what step 7 showed. When a run proves one, say so in the report and offer a card on the factory's repo to update this table. Every recipe but "tests that assert nothing" (its rules were only checked on planted samples, 2026-12-16) was trialled on a throwaway repo that lints through a shared config package treated as third-party (2026-12-07, ESLint 9 flat config; stylelint 18, knip 6, jscpd 5): every step 7 check passed, and `import-x/no-cycle` with the TypeScript resolver missed a two-file cycle that knip's `cycles` reported, which is why knip owns that class. The jscpd gate was rerun with jscpd 5.4.3 on 2026-12-08: the baseline update exits 0, the gate exits 0 with nothing new, 1 on a planted copy, and 0 after a baselined clone is removed (its entry stays).

| Recipe | Real-repo status |
|---|---|
| knip (dead code) | trialled: 37 of 40 dead items found, no live item called dead |
| knip (cycles), ESLint classes, stylelint, jscpd | unproven |

## Report (the PR body)

The coverage table before and after; per added class: the rules or tool, the file and place it went, today's count and how it landed; the decided items and the owner's answer to each; step 7's results; lint time before and after; how each baseline behaves; each recipe's proof status; cards filed.

## Check

The run fails when a gate command's result changed, a resolved config shows a changed or removed rule or plugin, the lockfile changed an existing package's version, the diff touches a file the approval didn't name or adds an inline disable, an added rule didn't report its planted violation and stayed in the PR, a known item from step 1 is missing from a tool's output, or a step 7 check could not run.

## Run record

When the run ends, at whatever step, append one line to the ledger with `upkeep-append.mjs ledger` ([LEDGER.md](../ledger/LEDGER.md#writing)) as optimize-comments' [RUN-RECORD.md](optimize-comments/RUN-RECORD.md#run-record) shows, with `skill` `guardrails`, `scope` `.`, `check` `fail` when the Check above failed or the run stopped before step 8 and `pass` otherwise, `metric` and `value` null, `comparable` `mode=full`, `report` null, `files` [R8's file count](../../SKILL.md#run-protocol-every-entry) of `.`, and `tokens` the `weighted` that `node ~/.claude/swf/bin/upkeep-spend.mjs --since <start>` prints, `<start>` being the UTC time (with `Z`) you noted when the run began (add `--brief "<one line of your own brief>"` if you are a subagent), or `null` with the tool's failure in `tokens_why`. The ledger refuses a line without `tokens` and `files`.

## Kept and committed

| File | Kind |
|---|---|
| `settled.jsonl` | record |
