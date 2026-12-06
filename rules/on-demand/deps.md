# Dependencies

Read before adding, removing or bumping a dependency.

- **Age floor:** take the newest version at least 3 days old, not the first one that fixes the issue. pnpm repos enforce it with `minimumReleaseAge: 4320` in `pnpm-workspace.yaml` (pnpm 10.16+); a stricter floor stays.
- **Core majors:** if that crosses a major of a core dependency (ORM, framework, test runner, build tool) whose changelog lists breaking changes, stop and ask: take the major now, or stay on the newest of the current major and file a card for the major.
- **pnpm lockfile:** after `pnpm add`/`remove`, read `git diff --text -- pnpm-lock.yaml` before committing. These re-resolve the whole workspace, so a loose range can rewrite unrelated importers (a workspace `link:` can become an unbuilt `file:` copy that fails CI typecheck but passes locally). If anything changed beyond your package, don't commit it or hand-restore the lockfile: say so, and fix the drifting range (`catalog:` or a pin) or file a card.
