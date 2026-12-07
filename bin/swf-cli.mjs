import { realpathSync } from 'node:fs';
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

/** YYYY-MM-DD in local time: nightly runs start late, when the UTC date is often already tomorrow. */
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
