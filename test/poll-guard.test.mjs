import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { pollKind } from '../hooks/poll-guard.mjs';
import { POWERSHELL_FORMS, verdictMismatches } from './fixtures/command-variants.mjs';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'poll-guard.mjs');
const work = mkdtempSync(join(tmpdir(), 'swf-poll-guard-'));
let stateDir;
after(() => rmSync(work, { recursive: true, force: true }));
beforeEach(() => {
  stateDir = mkdtempSync(join(work, 'state-'));
});

const TASK = 'C:/Users/u/AppData/Local/Temp/claude/abc/def/tasks/b1x2.output';

test('Bash: a while or until loop that sleeps, or a long for loop that does, is a poll', () => {
  for (const command of [
    'until curl -sf localhost:3000/health; do sleep 2; done',
    'while ! test -f done.flag; do sleep 5; done; echo ready',
    'while true\ndo\n  gh pr checks 12 && break\n  sleep 30\ndone',
    'while sleep 10; do gh run view 99; done',
    'while :; do for f in a b; do echo $f; done; sleep 1; done',
    'n=0; while [ $n -lt 5 ]; do n=$((n+1)); sleep 1; done',
    'bash -c "until docker ps | grep db; do sleep 3; done"',
    'while true; do { sleep 1; }; done',
    '(while true; do sleep 1; done)',
    'for i in $(seq 1 120); do gh pr checks 12 && break; sleep 30; done',
    'for i in {1..60}; do curl -sf localhost && break; sleep 2; done',
    'for i in 1 2 3; do gh run view 9 && break; sleep 1m; done',
  ]) {
    assert.equal(pollKind('Bash', command), 'loop', command);
    assert.deepEqual(verdictMismatches(command, (c) => pollKind('Bash', c)), [], command);
  }
});

test("Bash: a sleep then a read of a background task's output file is a poll", () => {
  for (const command of [`sleep 60 && tail -20 ${TASK}`, `sleep 30; cat "${TASK}"`, `for i in 1 2 3; do sleep 5; tail -5 ${TASK}; done`]) {
    assert.equal(pollKind('Bash', command), 'reread', command);
    assert.deepEqual(verdictMismatches(command, (c) => pollKind('Bash', c)), [], command);
  }
});

test('Bash near misses pass: loops without sleep, sleeps outside a while loop, data that names them', () => {
  for (const command of [
    'while read -r line; do echo "$line"; done < list.txt',
    'while read -r line; do echo "$line"; done < list.txt; sleep 1',
    'for i in 1 2 3; do curl -sf localhost && break; sleep 2; done',
    'for f in *.png; do convert "$f" out.jpg; sleep 1; done',
    'sleep 5; gh api repos/acme/app/actions/runs --jq .output',
    'sleep 2',
    `tail -20 ${TASK}`,
    `cat ${TASK}; sleep 1`,
    'sleep 1 && cat build.log',
    'echo "while true; do sleep 1; done"',
    'git commit -m "until the wait tool lands, no while loops that sleep"',
    "git commit -F - <<'EOF'\nwhile true; do sleep 1; done\nEOF",
    'grep -rn "sleep" src | while read -r l; do echo "$l"; done',
    'node scripts/sleep-sort.mjs',
    'npm run test -- --output=out.output',
  ]) {
    assert.equal(pollKind('Bash', command), null, command);
    assert.deepEqual(verdictMismatches(command, (c) => pollKind('Bash', c)), [], command);
  }
});

test('PowerShell: while, until and do loops that sleep, long for loops that do, and a sleep then a task output read are polls', () => {
  for (const command of [
    'while (-not (Test-Path done.flag)) { Start-Sleep -Seconds 5 }',
    'do { $r = gh pr checks 12; Start-Sleep 30 } until ($LASTEXITCODE -eq 0)',
    'do {\n  Start-Sleep -Milliseconds 500\n} while ((Get-Process node -ErrorAction SilentlyContinue))',
    'while ($true) { if (Test-Path x) { break }; sleep 2 }',
    'while ($i -lt 10) { [System.Threading.Thread]::Sleep(1000); $i++ }',
    'for ($i = 0; $i -lt 60; $i++) { gh pr checks 12; Start-Sleep 30 }',
    'foreach ($n in 1..3) { if (Test-Path x) { break }; Start-Sleep -Seconds 20 }',
  ]) {
    assert.equal(pollKind('PowerShell', command), 'loop', command);
    assert.deepEqual(verdictMismatches(command, (c) => pollKind('PowerShell', c), { forms: POWERSHELL_FORMS }), [], command);
  }
  assert.equal(pollKind('PowerShell', `Start-Sleep 30; Get-Content "${TASK}" -Tail 20`), 'reread');
});

test('PowerShell near misses pass', () => {
  for (const command of [
    'while ($line = $reader.ReadLine()) { Write-Output $line }',
    'foreach ($f in Get-ChildItem) { Start-Sleep 1; Remove-Item $f }',
    'for ($i = 0; $i -lt 3; $i++) { if (Test-Path x) { break }; Start-Sleep -Milliseconds 500 }',
    'Start-Sleep 5; $r.Output',
    'Start-Sleep 2 # then read x.output',
    'Start-Sleep 2',
    'Write-Output "while ($true) { Start-Sleep 1 }"',
    "git commit -m @'\nwhile ($true) { Start-Sleep 1 }\n'@",
    '# while ($true) { Start-Sleep 1 }\ngit status',
    `Get-Content "${TASK}" -Tail 20; Start-Sleep 1`,
    '$sleep = 3; while ($sleep -gt 0) { $sleep-- }',
    'Get-Job | Wait-Job -Timeout 60',
  ]) {
    assert.equal(pollKind('PowerShell', command), null, command);
    assert.deepEqual(verdictMismatches(command, (c) => pollKind('PowerShell', c), { forms: POWERSHELL_FORMS }), [], command);
  }
});

function hook(command, { tool = 'Bash', session = 's1', background } = {}) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, tool_name: tool, tool_input: { command, run_in_background: background }, cwd: work });
  const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'deny');
  return out.permissionDecisionReason;
}

test('the hook refuses a foreground poll once per command, naming the wait tools and the retry', () => {
  const poll = 'until curl -sf localhost:3000; do sleep 2; done';
  const reason = hook(poll);
  assert.match(reason, /a loop that sleeps/);
  assert.match(reason, /ci wait/);
  assert.match(reason, /Monitor tool/);
  assert.match(reason, /file a card/);
  assert.match(reason, /send it again unchanged/);
  assert.equal(hook(poll), null, 'the retry passes');
  assert.ok(hook('until curl -sf localhost:3001; do sleep 2; done'), 'another poll is refused on its own');
  assert.match(hook(`sleep 60; tail ${TASK}`), /re-reads a background task's output/);
  assert.ok(hook('while ($true) { Start-Sleep 1 }', { tool: 'PowerShell' }));
});

test('a background poll passes: its exit notifies the session', () => {
  assert.equal(hook('until curl -sf localhost:3000; do sleep 2; done', { background: true }), null);
});

test('the hook fails open on bad input', () => {
  const r = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(readFileSync(join(stateDir, 'poll-guard.log'), 'utf8'), /failed open/);
});
