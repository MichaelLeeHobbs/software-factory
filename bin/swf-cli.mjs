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
