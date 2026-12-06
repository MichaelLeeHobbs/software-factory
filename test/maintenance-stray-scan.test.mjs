import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'maintenance', 'scripts', 'stray-scan.ps1');
const hasPwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0;

test('stray-scan.ps1 parses without errors', { skip: !hasPwsh && 'pwsh not installed' }, () => {
  const check = `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${SCRIPT.replace(/'/g, "''")}', [ref]$null, [ref]$e); if ($e.Count) { $e | ForEach-Object { $_.Message }; exit 1 }`;
  const run = spawnSync('pwsh', ['-NoProfile', '-Command', check], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test('stray-scan.ps1 runs read-only and prints its summary line', { skip: (process.platform !== 'win32' || !hasPwsh) && 'Windows with pwsh only' }, () => {
  const run = spawnSync('pwsh', ['-NoProfile', '-File', SCRIPT], { encoding: 'utf8', timeout: 60000 });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /ORPHAN trees: \d+ .*cores: \d+/);
});
