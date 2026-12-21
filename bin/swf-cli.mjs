import { existsSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

// Windows refuses a rename onto a file any process has open, even for a moment (a reader, a virus scan), and says
// EPERM, EACCES or EBUSY (#342).
const IN_USE = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Writes `text` to `file` whole or not at all, waiting up to `waitMs` for a reader to let go; else throws. */
export function replaceFile(file, text, { waitMs = 2000, rename = renameSync } = {}) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  const end = Date.now() + waitMs;
  for (let pause = 5; ; pause = Math.min(pause * 2, 100)) {
    try {
      return rename(tmp, file);
    } catch (err) {
      if (!IN_USE.has(err.code) || Date.now() >= end) {
        rmSync(tmp, { force: true });
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
    }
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
