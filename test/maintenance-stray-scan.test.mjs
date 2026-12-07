import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'maintenance', 'scripts', 'stray-scan.ps1');
const hasPwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0;

const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();
const proc = (ProcessId, ParentProcessId, Name, hours, CommandLine = Name) => ({
  ProcessId,
  ParentProcessId,
  Name,
  CommandLine,
  CreationDate: ago(hours),
  WorkingSetSize: 1048576,
});

function scanVerdicts(procs, extraArgs = []) {
  const dir = mkdtempSync(join(tmpdir(), 'swf-stray-'));
  try {
    const snapshot = join(dir, 'procs.json');
    writeFileSync(snapshot, JSON.stringify(procs));
    const run = spawnSync('pwsh', ['-NoProfile', '-File', SCRIPT, '-All', '-Snapshot', snapshot, ...extraArgs], { encoding: 'utf8', timeout: 60000 });
    assert.equal(run.status, 0, run.stderr);
    return Object.fromEntries(
      [...run.stdout.matchAll(/^(ORPHAN\?|ORPHAN|OWNED)\s+(\d+)\s+(\S+)/gm)].map((m) => [m[2], `${m[1]} ${m[3]}`]),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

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

test('verdicts: only a gone or reused direct parent makes an ORPHAN; a live parent never does', { skip: !hasPwsh && 'pwsh not installed' }, () => {
  assert.deepEqual(
    scanVerdicts([
      proc(200, 999, 'node.exe', 5, 'node old-vite.js'),
      proc(300, 998, 'Cursor.exe', 10),
      proc(301, 300, 'node.exe', 5, 'node lsp-server.js'),
      proc(400, 997, 'Code.exe', 10),
      proc(401, 400, 'node.exe', 5, 'node tsserver.js'),
      proc(500, 996, 'claude.exe', 10),
      proc(501, 500, 'bash.exe', 5, 'bash -c "tail -f log"'),
      proc(600, 995, 'pwsh.exe', 1),
      proc(601, 600, 'node.exe', 5, 'node reused-parent.js'),
      proc(700, 994, 'node.exe', 0.5, 'node young.js'),
    ]),
    {
      200: 'ORPHAN GONE',
      301: 'ORPHAN? parent:Cursor.exe#300',
      401: 'OWNED Code.exe#400',
      501: 'OWNED claude.exe#500',
      601: 'ORPHAN GONE',
      700: 'ORPHAN? GONE',
    },
  );
});

const host = (pid, parent, hours) =>
  proc(pid, parent, 'cmd.exe', hours, String.raw`C:\WINDOWS\system32\cmd.exe /d /s /c ""C:\Apps\host\native-host.exe" chrome-extension://abcdefghijklmnop/ --parent-window=0" < \\.\pipe\chrome.nativeMessaging.in.1a2b > \\.\pipe\chrome.nativeMessaging.out.1a2b`);

test('an old idle orphan shell that launched the human\'s browser is ORPHAN?, so the browser and its hosts are never killed with it', { skip: !hasPwsh && 'pwsh not installed' }, () => {
  assert.deepEqual(
    scanVerdicts([
      proc(1000, 990, 'bash.exe', 5, 'bash -c "chrome.exe http://localhost:5173"'),
      proc(1001, 1000, 'chrome.exe', 4),
      host(1002, 1001, 3),
    ]),
    {
      1000: 'ORPHAN? GONE',
      1002: 'OWNED chrome.exe#1001',
    },
  );
});

test('a browser named in -Names is still never a stray root', { skip: !hasPwsh && 'pwsh not installed' }, () => {
  assert.deepEqual(scanVerdicts([proc(1100, 989, 'chrome.exe', 300), host(1101, 1100, 200)], ['-Names', 'chrome']), {
    1101: 'OWNED chrome.exe#1100',
  });
});

test('a native-messaging host is owned by its live browser, even when the browser\'s own launcher is gone', { skip: !hasPwsh && 'pwsh not installed' }, () => {
  assert.deepEqual(
    scanVerdicts([
      proc(800, 993, 'chrome.exe', 300),
      host(801, 800, 200),
      proc(802, 801, 'native-host.exe', 200),
      proc(850, 992, 'msedge.exe', 300),
      host(851, 850, 200),
      host(900, 991, 200),
    ]),
    {
      801: 'OWNED chrome.exe#800',
      851: 'OWNED msedge.exe#850',
      900: 'ORPHAN GONE',
    },
  );
});
