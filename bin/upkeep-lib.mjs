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

// The rule is skills/upkeep/references/finders/find-reinvention/CATALOG.md "Where": `clean-code/` inside the
// agent's project configuration folder, or `.clean-code/` at the repo root; an existing `clean-code/` in any
// root-level folder wins; two existing ones are an error the caller reports.
// `exists` is false when no folder exists yet and `home` is where the first write should go;
// `configDir: null` is an agent with no project configuration folder.
export function catalogHome(root, { configDir = '.claude' } = {}) {
  const found = [];
  if (isDir(join(root, '.clean-code'))) found.push(join(root, '.clean-code'));
  let entries = [];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {}
  for (const e of entries) {
    if (!e.isDirectory() || SKIP.has(e.name)) continue;
    const candidate = join(root, e.name, 'clean-code');
    if (isDir(candidate)) found.push(candidate);
  }
  if (found.length > 1) throw new CatalogHomeError(found.sort());
  if (found.length === 1) return { home: found[0], exists: true };
  return { home: configDir ? join(root, configDir, 'clean-code') : join(root, '.clean-code'), exists: false };
}
