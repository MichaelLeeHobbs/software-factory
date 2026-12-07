import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export class CatalogHomeError extends Error {
  constructor(candidates) {
    super(`two clean-code catalog folders exist, so there is no single home: ${candidates.join(' and ')}. Keep one and move the other's files into it.`);
    this.candidates = candidates;
  }
}

const isDir = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const SKIP = new Set(['.git', 'node_modules']);

// The rule: skills/upkeep/references/finders/find-reinvention/CATALOG.md, "Where". Given the names at a
// repo's top level, the folders (relative, with `/`) that may be its catalog; more than one existing is a conflict.
export const catalogCandidates = (names) => ['.clean-code', ...names.filter((name) => !SKIP.has(name)).map((name) => `${name}/clean-code`)];

// `configDir: null` is an agent with no project configuration folder.
export function catalogHome(root, { configDir = '.claude' } = {}) {
  let names = [];
  try {
    names = readdirSync(root);
  } catch {}
  // Stat each candidate rather than trusting the dirent: a symlinked or junctioned folder is not isDirectory().
  const found = catalogCandidates(names)
    .map((rel) => join(root, rel))
    .filter(isDir);
  if (found.length > 1) throw new CatalogHomeError(found.sort());
  if (found.length === 1) return { home: found[0], exists: true };
  return { home: configDir ? join(root, configDir, 'clean-code') : join(root, '.clean-code'), exists: false };
}
