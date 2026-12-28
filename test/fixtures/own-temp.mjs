// A temp folder of this test process's own, removed when the process ends. Every test file imports it first, since a
// module loaded before it may already have read the temp folder. A killed process leaves its folder, which the next
// one removes: the folder's name carries its owner's pid, and nothing but such a folder is ever deleted.
import { mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isAlive } from '../../bin/swf-sessions.mjs';

const home = join(tmpdir(), 'swf-test-runs');
const OWNED = /^(\d+)-[A-Za-z0-9]{6}$/;

// Never follows a link or a junction out of the folder. A folder that won't go is said, not thrown: it must not fail
// a run that passed.
function remove(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch (e) {
    writeSync(2, `own-temp: could not remove ${dir} (${e.code ?? e.message}); a later test run tries again\n`);
  }
}

function create() {
  for (let tries = 1; ; tries++) {
    mkdirSync(home, { recursive: true });
    try {
      return mkdtempSync(join(home, `${process.pid}-`));
    } catch (e) {
      // Another test process removed the empty `home` in between.
      if (e.code !== 'ENOENT' || tries === 5) throw e;
    }
  }
}

const own = create();
for (const entry of readdirSync(home, { withFileTypes: true })) {
  const owner = OWNED.exec(entry.name)?.[1];
  if (owner && entry.isDirectory() && !isAlive(Number(owner))) remove(join(home, entry.name));
}

// TEMP and TMP are what Windows reads, TMPDIR the rest; children inherit them.
for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = own;

process.on('exit', () => {
  remove(own);
  try {
    rmdirSync(home);
  } catch {
    // Other processes' folders are still in it.
  }
});
