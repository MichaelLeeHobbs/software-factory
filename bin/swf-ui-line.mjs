#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { isMain } from './swf-cli.mjs';
import { git, SOURCES } from './swf-profile.mjs';
import { isUiPath, slash } from './swf-rule-triggers.mjs';

// rules/on-demand/ui.md quotes this word for word; test/swf-ui-line.test.mjs holds the two together.
export const UI_LINE =
  "Before building or restyling a screen, use this repo's `create-ui`/`refactor-ui` skill, or load `modern-web-guidance` where installed; then follow the repo's visual language. Trivial edits (lint fixes, renames) need neither.";

const FRAMEWORKS = new Set(['react', 'vue', 'svelte', '@angular/core', 'solid-js', 'preact', 'astro', 'lit', 'next', 'nuxt', '@sveltejs/kit', '@remix-run/react']);
const NOT_SOURCE = /(^|\/)(node_modules|vendor|dist|build|coverage|fixtures|__fixtures__|tests?|e2e)\//i;
const COVERED = /modern-web-guidance|\b(create|refactor)-ui\b/;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function uiCoverage(repoDir = process.cwd()) {
  const dir = resolve(repoDir);
  const root = resolve(git(dir, ['rev-parse', '--show-toplevel']) ?? dir);
  const tracked = (git(root, ['ls-files', '-z']) ?? '').split('\0').filter(Boolean).map(slash);
  const uiFiles = tracked.filter((p) => isUiPath(p) && !NOT_SOURCE.test(p));
  const frameworks = new Set();
  for (const p of tracked.filter((f) => basename(f) === 'package.json' && !NOT_SOURCE.test(f))) {
    const pkg = readJson(join(root, p));
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const name of Object.keys(pkg?.[field] ?? {})) if (FRAMEWORKS.has(name)) frameworks.add(name);
    }
  }
  const contextFiles = tracked.filter((p) => SOURCES.includes(basename(p)));
  const coveredBy = contextFiles.find((p) => existsSync(join(root, p)) && COVERED.test(readFileSync(join(root, p), 'utf8'))) ?? null;
  const source = SOURCES.find((name) => existsSync(join(root, name))) ?? 'CLAUDE.md';
  return {
    root,
    frontEnd: uiFiles.length > 0 || frameworks.size > 0,
    uiFiles: uiFiles.length,
    examples: uiFiles.slice(0, 3),
    frameworks: [...frameworks].sort(),
    covered: Boolean(coveredBy),
    coveredBy,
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
      return 0;
    } else {
      process.stderr.write(`swf-ui-line: unknown argument \`${argv[i]}\`\n${USAGE}`);
      return 2;
    }
  }
  if (repo && !existsSync(repo)) {
    process.stderr.write(`swf-ui-line: no such directory: ${repo}\n`);
    return 2;
  }
  const result = uiCoverage(repo);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.frontEnd && !result.covered ? 1 : 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
