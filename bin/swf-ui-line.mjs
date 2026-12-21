#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { exitTable, isMain } from './swf-cli.mjs';
import { git, SOURCES } from './swf-profile.mjs';
import { isUiPath, slash } from './swf-rule-triggers.mjs';
import { readJson } from './swf-sessions.mjs';

const EXIT = exitTable({ ok: 0, missing: 1, usage: 2 });

// rules/on-demand/ui.md quotes this word for word; test/swf-ui-line.test.mjs holds the two together.
export const UI_LINE =
  "Before building or restyling a screen, use this repo's `create-ui`/`refactor-ui` skill, or load `modern-web-guidance` where installed; then follow the repo's visual language. Trivial edits (lint fixes, renames) need neither.";

const FRAMEWORKS = new Set(['react', 'vue', 'svelte', '@angular/core', 'solid-js', 'preact', 'astro', 'lit', 'next', 'nuxt', '@sveltejs/kit', '@remix-run/react']);
const NOT_SOURCE = /(^|\/)(node_modules|vendor|dist|build|coverage|fixtures|__fixtures__|tests?|e2e)\//i;
// HTML alone is as often docs, reports, templates or vendored pages as a screen.
const HTML = /\.html?$/i;
const COVERED = /modern-web-guidance|\b(create|refactor)-ui(?![\w-])/;
const DECLINE = /^[ \t>*_+#-]*(?:\d+[.)][ \t]+)?(?:\[[ xX]\][ \t]+)?[*_]*No UI line[*_]*[ \t]*:/im;
const FENCED = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm;

export function uiCoverage(repoDir = process.cwd()) {
  const dir = resolve(repoDir);
  const root = resolve(git(dir, ['rev-parse', '--show-toplevel']) ?? dir);
  const tracked = (git(root, ['ls-files', '-z']) ?? '').split('\0').filter(Boolean).map(slash);
  const uiFiles = tracked.filter((p) => isUiPath(p) && !HTML.test(p) && !NOT_SOURCE.test(p));
  const frameworks = new Set();
  for (const p of tracked.filter((f) => basename(f) === 'package.json' && !NOT_SOURCE.test(f))) {
    const pkg = readJson(join(root, p));
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const name of Object.keys(pkg?.[field] ?? {})) if (FRAMEWORKS.has(name)) frameworks.add(name);
    }
  }
  const contexts = tracked
    .filter((p) => SOURCES.includes(basename(p)) && !NOT_SOURCE.test(p) && existsSync(join(root, p)))
    .map((p) => ({ p, text: readFileSync(join(root, p), 'utf8') }));
  const coveredBy = contexts.find(({ text }) => COVERED.test(text.split('\n').filter((l) => !DECLINE.test(l)).join('\n')))?.p ?? null;
  // A nested package's decline speaks for that package only; the root file is the one setup writes the line to.
  const declinedBy = contexts.find(({ p, text }) => !p.includes('/') && DECLINE.test(text.replace(FENCED, '')))?.p ?? null;
  const source = SOURCES.find((name) => existsSync(join(root, name))) ?? 'CLAUDE.md';
  return {
    root,
    frontEnd: uiFiles.length > 0 || frameworks.size > 0,
    uiFiles: uiFiles.length,
    examples: uiFiles.slice(0, 3),
    frameworks: [...frameworks].sort(),
    covered: Boolean(coveredBy),
    coveredBy,
    declined: Boolean(declinedBy),
    declinedBy,
    file: join(root, source),
    line: UI_LINE,
  };
}

const USAGE = 'usage: swf-ui-line.mjs [--repo <dir>]\n';

function main(argv) {
  let repo;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo' && argv[i + 1]) repo = argv[++i];
    else if (argv[i] === '--help' || argv[i] === '-h') {
      process.stdout.write(USAGE);
      return EXIT.ok;
    } else {
      process.stderr.write(`swf-ui-line: unknown argument \`${argv[i]}\`\n${USAGE}`);
      return EXIT.usage;
    }
  }
  if (repo && !existsSync(repo)) {
    process.stderr.write(`swf-ui-line: no such directory: ${repo}\n`);
    return EXIT.usage;
  }
  const result = uiCoverage(repo);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.frontEnd && !result.covered && !result.declined ? EXIT.missing : EXIT.ok;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
