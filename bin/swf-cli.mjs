import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Compares real paths: Node realpaths the main module but leaves argv[1] as typed (symlinks, junctions, 8.3 names). */
export function isMain(moduleUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

// `envVar` names an override path, for tests and for Windows, where `name` may be an npm .cmd shim that a spawn
// with no shell cannot start. A .mjs/.cjs/.js override runs under node.
export function toolCommand(name, envVar, env = process.env) {
  const tool = env[envVar] || name;
  return /\.(mjs|cjs|js)$/i.test(tool) ? [process.execPath, [tool]] : [tool, []];
}

/** The nearest folder at or above `start` that holds a `.git` (a file in a linked worktree), or null. */
export function repoRoot(start) {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** YYYY-MM-DD in local time: nightly runs start late, when the UTC date is often already tomorrow. */
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// `*` stays within one path segment, `**` crosses them, and `**/` also matches no segment.
export function globToRegExp(glob) {
  // Repeated `**/` would nest optional groups that backtrack for seconds on a deep path.
  const g = glob.replace(/(?:\*\*\/)+/g, '**/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      i++;
      if (g[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
