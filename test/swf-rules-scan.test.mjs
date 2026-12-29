import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { localDate } from '../bin/swf-cli.mjs';
import { BIG_OUTPUT_CHARS, commandsWithDir, deliveryHeader, isDependencyCommand, isRepoConfigPath, isTestPath, matchRules, refusalHeader, RULES, simpleCommands, slash } from '../bin/swf-rule-triggers.mjs';
import { renderMarkdown, scanRules } from '../bin/swf-rules-scan.mjs';
import { POWERSHELL_BLOCK_FORMS, SHELL_FORMS, verdictMismatches } from './fixtures/command-variants.mjs';
import { runScript } from './fixtures/run-script.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'bin', 'swf-rules-scan.mjs');
const HOME = 'C:/Users/dev';
let work;
let projects;

const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();

function transcript(rel, entries) {
  const path = join(projects, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n')}\n`);
}

const call = (name, input, at = ago(1), id = `t${Math.random()}`) => ({
  type: 'assistant',
  timestamp: at,
  cwd: 'C:/work/acme/app',
  message: { content: [{ type: 'tool_use', id, name, input }] },
});
const result = (id, text) => ({ type: 'user', timestamp: ago(1), message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
const transition = (id, status) => [
  call('Bash', { command: `twg jira workitem transition --id APP-1 --transition-id ${id}` }, ago(1), `tr${id}`),
  result(`tr${id}`, [{ type: 'text', text: `+ Completed jira.workitem.transition.\nTransitioned APP-1 → ${status} (transition-id: ${id}).` }]),
];
const bash = (command, at) => call('Bash', { command }, at);
const readRule = (rule) => call('Read', { file_path: `C:\\Users\\dev\\.claude\\swf\\on-demand\\${rule}.md` });

const realHookDir = process.env.SWF_HOOK_STATE_DIR;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-rules-'));
  projects = join(work, 'projects');
  mkdirSync(projects);
  process.env.SWF_HOOK_STATE_DIR = join(work, 'hook-state');
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
  if (realHookDir === undefined) delete process.env.SWF_HOOK_STATE_DIR;
  else process.env.SWF_HOOK_STATE_DIR = realHookDir;
});

test('every on-demand rule file has a trigger, every trigger a file, and rules.md names the folder', () => {
  const files = readdirSync(join(ROOT, 'rules', 'on-demand')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  assert.deepEqual(Object.keys(RULES).sort(), files.sort());
  const core = readFileSync(join(ROOT, 'rules', 'rules.md'), 'utf8');
  assert.ok(core.includes('~/.claude/swf/on-demand/'), 'rules.md no longer names the on-demand folder');
});

const delivered = (toolUseID, ...rules) => ({
  type: 'attachment',
  timestamp: ago(1),
  attachment: { type: 'hook_additional_context', hookEvent: 'PreToolUse', toolUseID, content: [rules.map((r) => `${deliveryHeader(r, 'x')}\n\n# Rule`).join('\n\n')] },
});

test("the hook's delivery counts as read-first, though it is logged after the call it ran before", async () => {
  transcript('p/hook.jsonl', [call('Write', { file_path: 'D:/src/app/page.tsx' }, ago(1), 'w1'), delivered('w1', 'ui', 'deps'), bash('pnpm add zod')]);
  transcript('p/other.jsonl', [call('Write', { file_path: 'D:/src/app/page.tsx' }, ago(1), 'w2'), { type: 'attachment', attachment: { type: 'hook_additional_context', toolUseID: 'w2', content: ['antibody note'] } }]);
  const r = await scanRules({ projectsDir: projects, home: HOME });
  assert.deepEqual(r.rules.ui, { triggered: 2, sessions: 2, 'read-first': 1, 'read-late': 0, missed: 1 });
  assert.equal(r.rules.deps['read-first'], 1);
});

test('sessions: a refused start_session counts as read-first; a start with no refusal or delivery is missed', async () => {
  const refused = `PreToolUse:mcp__ccd_session__start_session hook error: ${refusalHeader('sessions', 'start_session')}\n\n# Rule`;
  transcript('p/refused.jsonl', [call('mcp__ccd_session__start_session', { title: 'a' }, ago(1), 's1'), result('s1', refused), call('mcp__ccd_session__start_session', { title: 'a' }, ago(1), 's2')]);
  transcript('p/bare.jsonl', [call('mcp__ccd_session__start_session', { title: 'b' }, ago(1), 's3'), result('s3', 'started')]);
  const r = await scanRules({ projectsDir: projects, home: HOME });
  assert.deepEqual(r.rules.sessions, { triggered: 2, sessions: 2, 'read-first': 1, 'read-late': 0, missed: 1 });
});

test('sessions started before the plugin was last updated are kept out of the since-the-update count (#256)', async () => {
  const write = (at) => call('Write', { file_path: 'D:/src/app/a.test.ts' }, at, `w${at}`);
  const start = (at) => ({ type: 'user', timestamp: at, message: { content: 'go' } });
  transcript('p/old.jsonl', [start(ago(30)), write(ago(20))]);
  transcript('p/old/subagents/agent-1.jsonl', [start(ago(10)), write(ago(9))]);
  transcript('p/long.jsonl', [start(ago(30)), write(ago(2))]);
  transcript('p/new.jsonl', [start(ago(5)), call('Write', { file_path: 'D:/src/app/a.test.ts' }, ago(4), 'n1'), delivered('n1', 'tests')]);
  transcript('p/new2.jsonl', [start(ago(5)), call('Write', { file_path: 'D:/src/app/a.test.ts' }, ago(4), 'n2'), delivered('n2', 'tests')]);
  transcript('p/new2/subagents/agent-1.jsonl', [start(ago(3)), call('Write', { file_path: 'D:/src/app/b.test.ts' }, ago(3), 'n3')]);
  const none = await scanRules({ projectsDir: projects, home: HOME });
  assert.equal(none.sinceUpdate, null, 'no install record');
  assert.match(renderMarkdown(none), /no record of the plugin's last update/);

  mkdirSync(join(work, 'plugins'));
  const installs = { 'swf@acme-market': [{ lastUpdated: ago(40) }, { lastUpdated: ago(12) }], 'other@acme-market': [{ lastUpdated: ago(1) }] };
  writeFileSync(join(work, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: installs }));
  const r = await scanRules({ projectsDir: projects, home: HOME });
  assert.equal(r.rules.tests.triggered, 6);
  assert.deepEqual(r.sinceUpdate.rules.tests, { triggered: 3, sessions: 2, 'read-first': 2 });
  assert.deepEqual(r.misses.filter((m) => m.sinceUpdate).map((m) => [m.session, m.subagent]), [['new2', true]]);
  const md = renderMarkdown(r);
  assert.match(md, /^\| tests \|.*\| 33% \| 2\/3 \(67%\), 2 sessions \|$/m);
  assert.equal(md.match(/, session started before the update$/gm).length, 3);
});

test('leftovers: closing, merging or filing a card counts; reading a card or a PR does not', async () => {
  for (const [i, c] of [
    'gh pr merge 12 --merge',
    'gh issue create --title x --body-file b.md',
    'twg jira workitem create --space APP --type Task --summary x',
    'node ~/.claude/swf/bin/swf-card.mjs close APP-1 done --reason x',
    'node ~/.claude/swf/bin/swf-card.mjs start APP-1',
    'twg jira workitem view --id APP-1',
    'twg jira workitem transition --id APP-1',
    'gh issue view 12',
    'gh pr view 12',
    'git commit -m "then gh issue close 3"',
  ].entries()) transcript(`p/lo${i}.jsonl`, [bash(c)]);
  const r = await scanRules({ projectsDir: projects, home: HOME });
  assert.equal(r.rules.leftovers.triggered, 4);
  assert.deepEqual(r.misses.map((m) => m.trigger).sort(), ['gh issue create', 'gh pr merge', 'swf-card close', 'twg jira workitem create']);
});

test('dependency commands: changes count, plain installs and other verbs do not', () => {
  for (const c of [
    'pnpm add zod',
    'npm i -D vitest',
    'cd app && pnpm --dir web add zod',
    'npm.cmd install left-pad',
    'yarn remove lodash',
    'pnpm up --latest',
    'CI=1 bun add hono',
    'pip install requests',
    'cargo add serde',
    'go get example.com/mod',
    'pnpm add zod > out.txt 2>&1',
    'npm i --prefix web zod',
    'pnpm -r add zod',
    'pnpm install zod',
    'sudo npm i zod',
    'python -m pip install requests',
    'uv pip install requests',
    'bash -c "pnpm add zod"',
    'pnpm add zod | tee "C:/logs/a b.txt"',
  ]) assert.equal(isDependencyCommand(c), true, c);
  for (const c of [
    'npm install',
    'npm ci',
    'pnpm install --frozen-lockfile',
    'pnpm install --frozen-lockfile 2>&1',
    'npm install > "C:/tmp/install log.txt"',
    'pnpm install --frozen-lockfile > "C:/tmp/i.txt" 2>&1; echo $?',
    'pnpm --dir D:/src/app install --frozen-lockfile > C:/tmp/i.txt 2>&1; echo "install=$?"',
    '(test -d node_modules || pnpm install --frozen-lockfile) > "C:/tmp/c.txt" 2>&1 && pnpm typecheck',
    'npm run add',
    'pnpm test',
    'echo pnpm add x',
    'git add .',
    'pip install -r requirements.txt',
    'pnpm worktree remove old',
    'npm install --prefix web',
    'npm i -g typescript',
    'pnpm add --global serve',
    'git commit -m "bump: x && pnpm add zod"',
    'yarn',
  ])
    assert.equal(isDependencyCommand(c), false, c);
});

test('tool-facts: prose, a brief or a message to a session that adds or removes a "can\'t" matches; code, and prose without one, do not (#361, #380)', () => {
  const call = (name, input) => RULES['tool-facts'].call({ name, input });
  assert.equal(call('Write', { file_path: 'C:/n/note.md', content: "twg can't set priority" }), 'Write note.md');
  assert.equal(call('Edit', { file_path: 'D:/r/docs/a.md', old_string: 'gh cannot list them', new_string: 'gh lists them' }), 'Edit a.md', 'retiring a fact');
  assert.equal(call('MultiEdit', { file_path: 'D:/r/a.txt', edits: [{ old_string: 'x', new_string: 'the app can\u2019t start it' }] }), 'MultiEdit a.txt');
  assert.equal(call('mcp__ccd_session__start_session', { prompt: "Note: archiving can't be done from here." }), 'start_session brief');
  assert.equal(call('Agent', { prompt: 'twg cannot set it.' }), 'Agent brief');
  assert.equal(call('Write', { file_path: 'D:/r/bin/a.mjs', content: "throw new Error(\"can't start\")" }), null, 'code');
  assert.equal(call('Write', { file_path: 'C:/n/note.md', content: 'twg sets priority' }), null);
  assert.equal(call('Agent', { prompt: 'Review the diff.' }), null);
  for (const name of ['SendMessage', 'mcp__ccd_session_mgmt__send_message']) {
    assert.equal(call(name, { message: "Blocked: gh can't merge it" }), 'message to a session', name);
    assert.equal(call(name, { message: 'Merged.' }), null, name);
    assert.equal(call(name, {}), null, name);
  }
  assert.equal(call('mcp__chat__send_message', { message: "I can't make it" }), null, 'a chat message to a person');
  for (const [name, command, matches] of [
    ['Bash', "cat >> notes/ledger.md <<'EOF'\ntwg can't set it\nEOF", true],
    ['Bash', 'cat >> "C:/my notes/ledger.md" <<EOF\ntwg cannot set it\nEOF', true],
    ['Bash', 'echo "twg can\'t set it" | tee -a notes.md', true],
    ['Bash', `node -e "const f='ledger.md'; require('fs').appendFileSync(f, 'twg cannot set it')"`, true],
    ['PowerShell', 'Add-Content -Path .\\ledger.md -Value "twg cannot set it"', true],
    ['Bash', 'grep -rn "cannot" rules/rules.md', false],
    ['Bash', 'grep -rn "cannot" rules/rules.md > "$S/hits.txt"', false],
    ['Bash', 'git commit -m "say why twg cannot set it, in notes.md"', false],
    ['Bash', "cat > a.mjs <<'EOF'\nthrow new Error('cannot start');\nEOF", false],
    ['Bash', 'echo "twg sets it" >> notes.md', false],
    ['Bash', `node -e "xs.map(f=>'README.md'); throw new Error('cannot')"`, false],
  ]) assert.equal(call(name, { command }), matches ? `${name} write to a doc` : null, command);
});

test('machine-load: text that starts several processes running a loop that only burns CPU matches; a near miss in any one of the three does not (#292)', () => {
  const call = (name, text) => RULES['machine-load'].call({ name, input: name === 'Write' ? { file_path: 'D:/t/burn.mjs', content: text } : { command: text } });
  const forked = "for (let i = 0; i < 8; i++) fork('w.js');\n";
  const served = "for (let i = 0; i < 3; i++) spawn('node', ['server.js', String(ports[i])]);\n";
  const pyProcs = 'procs = [Process(target=f) for p in range(3)]\n';
  const matching = [
    ['workers sized by the core count', 'Write', ["import { cpus } from 'node:os';", "new Worker('let x = 0; while (true) { x += Math.sqrt(x + 1); }', { eval: true });", 'const n = cpus().length;'].join('\n')],
    ['spawns of an endless loop in a for', 'Write', "for (let i = 0; i < 8; i++) spawn('node', ['-e', 'while(true){}']);"],
    ['a timed burner with maths in a nested loop', 'Write', "Array.from({ length: 4 }, () => new Worker('const end = Date.now() + 3e4; let x = 0; while (Date.now() < end) { for (let i = 0; i < 1e6; i++) { x += Math.sqrt(i); } }', { eval: true }));"],
    ['an endless for with a clocked break', 'Write', "Array.from({ length: 4 }, () => new Worker('let x = 1; for (;;) { if (Date.now() > end) break; x += Math.sqrt(x); }', { eval: true }));"],
    ['a backgrounded burner in a shell loop', 'Bash', 'for i in $(seq 8); do while true; do :; done & done'],
    ['python multiprocessing', 'Write', ['import multiprocessing', 'def burn():', '    x = 1', '    while True:', '        x = x * 3 + 1', 'procs = [multiprocessing.Process(target=burn) for _ in range(8)]'].join('\n')],
    ['PowerShell jobs', 'PowerShell', '1..16 | % { Start-Job { $x = 1; while ($true) { $x = [Math]::Sqrt($x + 2) } } }'],
    ['a bare for(;;); under a core-sized Array.from', 'Bash', `node -e "const { spawn } = require('child_process'); Array.from({ length: require('os').cpus().length * 2 }, () => spawn(process.execPath, ['-e', 'for(;;);']))"`],
    ['a bare timed while under a plain counted Array.from', 'Write', "Array.from({ length: 8 }, () => spawn(process.execPath, ['-e', 'const t=Date.now();while(Date.now()-t<60000);']));"],
    ['an unbraced endless statement', 'Write', "for (let i = 0; i < 4; i++) fork('-e', ['let x=0;for(;;) x++;']);"],
    ['a for head that reads a clock, with Array and fill in the body', 'Write', "Array.from({ length: 4 }, () => spawn(process.execPath, ['-e', 'for (const t = Date.now(); Date.now() - t < 5e3;) { const a = new Array(1e5).fill(t); }']));"],
    ['a subshell burner backgrounded', 'Bash', 'for i in $(seq 8); do (while :; do :; done) & done'],
    ['a braced burner backgrounded', 'Bash', 'for i in 1 2 3 4; do { while true; do :; done; } & done'],
    ['a burner inside a quoted bash -c', 'Bash', 'for i in {1..8}; do timeout 30 bash -c "while true; do :; done" & done'],
    ['a timed shell burner in a subshell', 'Bash', 'for i in 1 2 3 4; do (end=$((SECONDS+30)); while [ $SECONDS -lt $end ]; do :; done) & done'],
    ['PowerShell foreach over a range', 'PowerShell', 'foreach ($i in 1..8) { Start-Job { while ($true) { $x = 1 } } }'],
    ['PowerShell counted for', 'PowerShell', 'for ($i = 0; $i -lt 8; $i++) { Start-Job { while ($true) { $x = 1 } } }'],
    ['a PowerShell clock in parentheses', 'PowerShell', '1..8 | % { Start-Job { $e = (Get-Date).AddSeconds(60); while ((Get-Date) -lt $e) { } } }'],
    ['a JS clock in parentheses', 'Write', "for (let i = 0; i < 8; i++) spawn('node', ['-e', 'const t=Date.now(); while ((Date.now() - t) < 60000) {}']);"],
  ];
  const unmatched = (rows, want) => rows.filter(([, name, text]) => Boolean(call(name, text)) !== want).map(([what]) => what);
  assert.deepEqual(unmatched(matching, true), []);
  assert.equal(call('Write', matching[0][2]), 'Write burn.mjs');
  assert.equal(call('Bash', matching[4][2]), 'Bash load script');

  const nearMisses = [
    ['several processes whose loop is a do-while poll', 'Write', "for (let i = 0; i < cpus().length; i++) fork('w.js');\ndo { await sleep(5); } while (Date.now() < end);"],
    ['a loop that calls a function', 'Write', forked + 'while (true) { poll(); }'],
    ['a loop that awaits', 'Write', forked + 'while (true) { await tick; }'],
    ['a loop that breaks on a flag', 'Write', forked + 'while (true) { if (done) break; i++; }'],
    ['PowerShell jobs that sleep', 'PowerShell', '1..4 | % { Start-Job { while ($true) { Start-Sleep 1 } } }'],
    ['a regex exec in a counted repeat', 'Write', 'Array.from({ length: 4 }, () => re.exec(s));\nwhile (true) { x++; }'],
    ['a database pool in a counted repeat', 'Write', 'for (let i = 0; i < 4; i++) pools.push(new Pool({ max: 2 }));\nwhile (true) { x++; }'],
    ['a timed loop that awaits in its condition', 'Write', served + 'while (Date.now() < deadline && !(await allUp(ports)));'],
    ['a do-while whose condition awaits', 'Write', served + 'do { tries++; } while (Date.now() < deadline && !(await allUp()));'],
    ['a do-while tail with a statement after it', 'Write', served + 'do {\n  await sleep(50)\n} while (Date.now() < deadline)\nconst ok = true'],
    ['a python loop with a blank line before its sleep', 'Write', pyProcs + 'while True:\n    n += 1\n\n    time.sleep(1)'],
    ['a python body whose only call is past the sixth line', 'Write', pyProcs + 'while True:\n' + '    n += 1\n'.repeat(6) + '    f(n)'],
    ['a shell loop that sleeps', 'Bash', 'for i in $(seq 8); do while true; do sleep 1; done & done'],
    ['one spawned endless loop with a timeout, a sandbox fixture', 'Write', "spawn('node', ['-e', 'while(true){}'], { timeout: 1000 });"],
    ['a core-sized worker pool doing real work', 'Write', ["const n = availableParallelism();", "for (let i = 0; i < n; i++) new Worker('./w.js');", 'while (true) { const item = queue.shift(); if (!item) break; handle(item); }'].join('\n')],
    ['spawnSync of timeout fixtures in a loop', 'Write', "for (let i = 0; i < 8; i++) spawnSync('node', ['-e', 'while(true){}'], { timeout: 500 });"],
    ['a core count and an endless loop in a script that starts nothing', 'Write', 'const n = cpus().length;\nwhile (true) { x += Math.sqrt(x); }'],
    ['one worker at a time, awaited in a counted loop', 'Write', "const src = 'while (true) {}';\nfor (let i = 0; i < 5; i++) {\n  await new Promise((resolve) => {\n    const w = new Worker(src, { eval: true });\n    w.on('exit', resolve);\n  });\n}"],
    ['one fork at a time, awaited over a list of cases', 'Write', "const burn = 'while(true){}';\nfor (const k of ['message', 'stack']) {\n  await new Promise((r) => {\n    const c = fork(process.argv[1], [k]);\n    c.on('exit', r);\n  });\n}"],
    ['a fixture string just above a single worker', 'Write', "const src = 'while(true){}';\n\n\nconst w = new Worker(src, { eval: true });"],
    ['a counted loop closed above a single worker', 'Write', "for (let i=0;i<50;i++) keep.push(i);\nconst src = 'while (true) {}';\nconst w = new Worker(src, { eval: true });"],
    ['a shell for loop that ends before an unrelated backgrounded loop', 'Bash', "for i in $(seq 1 120); do gh pr checks 12 && break; sleep 30; done\nwhile true; do sleep 1; done &\nnode -e 'while(1){}'"],
  ];
  assert.deepEqual(unmatched(nearMisses, false), []);

  for (const c of [{}, { name: 'Write' }, { name: 'Write', input: { content: 42 } }, { name: 'Bash', input: { command: ['x'] } }, { name: 'Edit', input: { content: matching[1][2] } }])
    assert.equal(RULES['machine-load'].call(c), null, JSON.stringify(c));
});

test('repo config paths: repo or worktree settings, .gitignore or .mcp.json; not skills or the user .claude', () => {
  assert.equal(isRepoConfigPath('D:/src/app/.claude/worktrees/x/.claude/settings.json', HOME), true);
  assert.equal(isRepoConfigPath('D:\\src\\app\\.claude\\settings.json', HOME), true);
  assert.equal(isRepoConfigPath('D:/src/app/.claude/settings.local.json', HOME), true);
  assert.equal(isRepoConfigPath('D:/src/app/.claude/skills/x/SKILL.md', HOME), false);
  assert.equal(isRepoConfigPath('C:/Users/dev/.claude/projects/p/memory/.gitignore', HOME), false);
  assert.equal(isRepoConfigPath('D:/src/app/.gitignore', HOME), true);
  assert.equal(isRepoConfigPath('D:/src/app/.mcp.json', HOME), true);
  assert.equal(isRepoConfigPath('C:\\Users\\Dev\\.claude\\settings.json', HOME), false);
  assert.equal(isRepoConfigPath('D:/src/app/.claude/worktrees/x/src/a.ts', HOME), false);
  assert.equal(isRepoConfigPath('D:/src/app/src/a.ts', HOME), false);
});

test('test paths by stack convention; a name that only contains "test" is not one', () => {
  for (const p of ['D:\\src\\app\\web\\page.test.tsx', 'src/a.spec.ts', 'test/a.test.mjs', 'pkg/parse_test.go', 'tests/test_parse.py', 'app/parse_test.py', 'spec/user_spec.rb', 'src/ParserTest.java', 'src/ParserTests.cs', 'src/ParserIT.kt', 'tests/ParserTest.php', 'Tests/ParserTests.swift', 'src/__tests__/parse.js'])
    assert.equal(isTestPath(p), true, p);
  for (const p of ['src/Latest.java', 'src/contest.py', 'src/attest.ts', 'test/fixtures/growth.mjs', 'docs/testing.md', 'tsconfig.spec.json', 'appsettings.Test.json', '.env.test.local', 'docker-compose.test.yml', 'src/__tests__/__snapshots__/a.snap', ''])
    assert.equal(isTestPath(p), false, p);
});

test('a rule read before its first trigger is read-first; after it, read-late; never, missed', async () => {
  transcript('p/first.jsonl', [readRule('deps'), bash('pnpm add zod')]);
  transcript('p/late.jsonl', [bash('pnpm add zod'), readRule('deps')]);
  transcript('p/never.jsonl', [call('Edit', { file_path: 'D:/src/app/web/page.tsx' }), call('Edit', { file_path: 'D:/src/app/web/b.css' })]);
  transcript('p/close.jsonl', [...transition(7, 'In Progress'), readRule('leftovers'), ...transition(31, 'Done')]);
  transcript('p/start.jsonl', [...transition(7, 'In Progress')]);
  transcript('p/tests.jsonl', [call('Edit', { file_path: 'D:/src/app/web/page.test.tsx' })]);
  const result = await scanRules({ projectsDir: projects, home: HOME });
  assert.deepEqual(result.rules.deps, { triggered: 2, sessions: 2, 'read-first': 1, 'read-late': 1, missed: 0 });
  assert.deepEqual(result.rules.ui, { triggered: 1, sessions: 1, 'read-first': 0, 'read-late': 0, missed: 1 });
  assert.deepEqual(result.rules.leftovers, { triggered: 1, sessions: 1, 'read-first': 1, 'read-late': 0, missed: 0 });
  assert.deepEqual(result.rules.tests, { triggered: 1, sessions: 1, 'read-first': 0, 'read-late': 0, missed: 1 });
  assert.equal(result.rules['repo-config'].triggered, 0);
  assert.equal(result.misses.length, 3);
  assert.deepEqual(result.misses.find((m) => m.rule === 'ui').trigger, 'Edit page.tsx');
  assert.deepEqual(result.misses.find((m) => m.rule === 'tests').trigger, 'Edit page.test.tsx');
});

test('a read through Bash counts, and a subagent is checked on its own but reported under its session', async () => {
  transcript('p/s1.jsonl', [bash('cat ~/.claude/swf/on-demand/deps.md'), bash('npm i zod')]);
  transcript('p/s1/subagents/agent-a.jsonl', [bash('npm i zod')]);
  writeFileSync(join(projects, 'p', 's1', 'custom-title.json'), JSON.stringify({ title: 'Build APP-1' }));
  const result = await scanRules({ projectsDir: projects, home: HOME });
  assert.deepEqual(result.rules.deps, { triggered: 2, sessions: 1, 'read-first': 1, 'read-late': 0, missed: 1 });
  assert.deepEqual(
    { session: result.misses[0].session, subagent: result.misses[0].subagent, title: result.misses[0].title },
    { session: 's1', subagent: true, title: 'Build APP-1' },
  );
});

test('PowerShell calls count as shell commands, and Grep or the repo copy count as reads', async () => {
  transcript('p/ps.jsonl', [call('PowerShell', { command: 'Get-Content $HOME\\.claude\\swf\\on-demand\\deps.md' }), call('PowerShell', { command: 'pnpm add zod' })]);
  transcript('p/grep.jsonl', [call('Grep', { pattern: 'x', path: 'D:/src/software-factory/rules/on-demand/ui.md' }), call('MultiEdit', { file_path: 'D:/src/app/a.vue' })]);
  transcript('p/nb.jsonl', [call('NotebookEdit', { notebook_path: 'D:/src/app/page.html' })]);
  const result = await scanRules({ projectsDir: projects, home: HOME });
  assert.equal(result.rules.deps['read-first'], 1);
  assert.deepEqual(result.rules.ui, { triggered: 2, sessions: 2, 'read-first': 1, 'read-late': 0, missed: 1 });
  assert.equal(result.misses[0].trigger, 'NotebookEdit page.html');
});

test('a Jira transition through the twg-json helper counts on a JSON finish status; Done with no read is missed', async () => {
  transcript('p/tj.jsonl', [
    call('Bash', { command: 'node "C:/Users/dev/.claude/swf/bin/twg-json.mjs" jira workitem transition --id APP-2 --transition-id 31 -o json' }, ago(1), 'tj1'),
    result('tj1', '{"ok":true,"data":{"key":"APP-2","toName":"Done"}}'),
  ]);
  const r = await scanRules({ projectsDir: projects, home: HOME });
  assert.deepEqual(r.rules.leftovers, { triggered: 1, sessions: 1, 'read-first': 0, 'read-late': 0, missed: 1 });
});

test('search: the first big output counts, with a transition in the same call counted too; smaller outputs never do', async () => {
  const big = 'x'.repeat(BIG_OUTPUT_CHARS);
  transcript('p/big.jsonl', [call('Grep', { pattern: 'x' }, ago(1), 'g1'), result('g1', big), delivered('g1', 'search')]);
  transcript('p/both.jsonl', [call('Bash', { command: 'twg jira workitem transition --id APP-1 --transition-id 31' }, ago(1), 'b1'), result('b1', `Transitioned APP-1 → Done\n${big}`)]);
  transcript('p/small.jsonl', [call('Read', { file_path: 'a.ts' }, ago(1), 'r1'), result('r1', big.slice(1))]);
  const { rules } = await scanRules({ projectsDir: projects, home: HOME });
  assert.deepEqual(rules.search, { triggered: 2, sessions: 2, 'read-first': 1, 'read-late': 0, missed: 1 });
  assert.equal(rules.leftovers.missed, 1);
});

test('a read made before the window still counts for a trigger inside it', async () => {
  transcript('p/span.jsonl', [call('Read', { file_path: 'C:/Users/dev/.claude/swf/on-demand/deps.md' }, ago(200)), bash('pnpm add zod')]);
  const r = await scanRules({ projectsDir: projects, hours: 168, home: HOME });
  assert.equal(r.rules.deps['read-first'], 1);
});

test('calls before the window are ignored, and a bad line is counted without losing the file', async () => {
  transcript('p/s2.jsonl', [bash('pnpm add old', ago(200)), 'not json', bash('pnpm add zod')]);
  const result = await scanRules({ projectsDir: projects, hours: 168, home: HOME });
  assert.equal(result.badLines, 1);
  assert.equal(result.misses.length, 1);
  assert.equal(result.misses[0].trigger, 'pnpm add zod');
});

test('the command parser reads every shell spelling of a command as the command itself (#358)', () => {
  const last = (command) => simpleCommands(command).filter(([tool]) => !['true', 'fi'].includes(tool)).at(-1);
  for (const c of ['pnpm add zod', 'git -C app commit -m wip', 'gh issue close 12 --comment=done', 'sleep 30']) {
    assert.deepEqual(verdictMismatches(c, last, { forms: SHELL_FORMS }), [], c);
  }
  for (const c of ['pnpm add zod', 'npm install --save-dev=true left-pad', 'pip install --index-url https://x/simple requests', 'npm ci']) {
    assert.deepEqual(verdictMismatches(c, isDependencyCommand, { valueFlags: ['--index-url'] }), [], c);
  }
  const rules = (command) => matchRules({ name: 'Bash', input: { command } }, HOME).map(([rule]) => rule);
  for (const [c, want] of [['claude plugin install swf', ['repo-config', 'search']], ['gh issue close 12 --comment done', ['search', 'leftovers']], ['git status', ['search']]]) {
    assert.deepEqual(rules(c), want, c);
    assert.deepEqual(verdictMismatches(c, rules, { valueFlags: ['--comment'] }), [], c);
  }
});

test('the command parser reads past shell keywords to the command, and only where a command starts (#398)', () => {
  for (const [command, want] of [
    ['if git diff --quiet; then npm install x; elif ! CI=1 npm test; then git status; else ls; fi', [['git', 'diff', '--quiet'], ['npm', 'install', 'x'], ['npm', 'test'], ['git', 'status'], ['ls'], ['fi']]],
    ['while read -r b; do\ngit switch $b\ndone', [['read', '-r', 'b'], ['git', 'switch', '$b'], ['done']]],
    ['until time -p git fetch; do { sleep 1; }; done', [['git', 'fetch'], ['sleep', '1'], ['done']]],
    ["if true; then bash -c 'if a; then b; fi'; fi", [['true'], ['a'], ['b'], ['fi'], ['fi']]],
    ['& { npm install }', [['npm', 'install']]],
    ['echo then git switch main', [['echo', 'then', 'git', 'switch', 'main']]],
    ['git commit -m "x; then git switch main"', [['git', 'commit', '-m', 'x; then git switch main']]],
  ]) assert.deepEqual(simpleCommands(command), want, command);
});

test('the command parser finds a command in a subshell, case arm, function body or PowerShell block (#406)', () => {
  const git = ['git', 'switch', 'main'];
  for (const [command, want] of [
    ['(git switch main) && ls', [git, ['ls']]],
    ['if ! (cd app && git switch main 2>&1); then ls; fi', [['cd', 'app'], git, ['ls'], ['fi']]],
    ['case $b in main) git switch main;; esac; ls', [['case', '$b', 'in'], git, ['ls']]],
    ['case "$b" in\n  # 1) first\n  (a|"b c") ls ;;\n  @(q|r)*) git switch main\nesac', [['case', '$b', 'in'], ['ls'], git]],
    ['case $a in x) case $b in y) ls;; esac;; z) git switch main;; esac', [['case', '$a', 'in'], ['case', '$b', 'in'], ['ls'], git]],
    ['f() { git switch main; }; f', [git, ['f']]],
    ['f ()\n{\n  git switch main\n}', [git]],
    ['f() (git switch main)', [git]],
    ['{ (git switch main) }', [git]],
    ['if ((Test-Path x) -and $y) {git switch main} else {ls}', [['((Test-Path', 'x)', '-and', '$y)'], git, ['ls']]],
    ['if (Test-Path x) {} else { git switch main }', [['Test-Path', 'x'], git]],
  ]) assert.deepEqual(simpleCommands(command), want, command);
  const finds = (command) => simpleCommands(command).some((words) => words.join(' ') === 'git switch main');
  assert.deepEqual(verdictMismatches('git switch main', finds, { forms: POWERSHELL_BLOCK_FORMS }), []);
});

test('a parenthesis or brace that opens no command stays in its word (#406)', () => {
  for (const [command, want] of [
    ['echo "(git switch main)" \'f() { git switch main; }\'', [['echo', '(git switch main)', 'f() { git switch main; }']]],
    ['git commit -m "fix (a); case b) (git switch main)"', [['git', 'commit', '-m', 'fix (a); case b) (git switch main)']]],
    ['echo $(git switch main)', [['echo', '$(git', 'switch', 'main)']]],
    ['((i++)); n=$((n + (2 * 3))) ls', [['((i++))'], ['+', '(2', '*', '3)))', 'ls']]],
    ['for ((i=0; i<3; i++)); do ls; done', [['for', '((i=0'], ['i++))'], ['ls'], ['done']]],
    ['for i in {1..3}; do ls; done', [['for', 'i', 'in', '{1..3}'], ['ls'], ['done']]],
    ['git stash drop stash@{0}', [['git', 'stash', 'drop', 'stash@{0}']]],
    ['find . \\( -name a \\) -exec rm {} +', [['find', '.', '\\(', '-name', 'a', '\\)', '-exec', 'rm', '{}', '+']]],
    ['apt-get install {a,b}', [['apt-get', 'install', '{a,b}']]],
    ['echo ${x} { git switch main }', [['echo', '${x}', '{', 'git', 'switch', 'main', '}']]],
    ['Write-Output {git switch main}', [['Write-Output', '{git', 'switch', 'main}']]],
    ['echo case in main) git switch main', [['echo', 'case', 'in', 'main)', 'git', 'switch', 'main']]],
  ]) assert.deepEqual(simpleCommands(command), want, command);
});

test('a cd inside a subshell does not move what follows it; one in a case arm, function or block does (#406)', () => {
  const dirs = (command) => commandsWithDir(command, '/r').filter(({ words }) => words[0] === 'ls').map(({ dir }) => slash(dir).replace(/^.*\/r(?=\/|$)/, ''));
  for (const [command, want] of [
    ['(cd a && ls); ls', ['/a', '']],
    ['(cd a; (cd b; ls); ls); ls', ['/a/b', '/a', '']],
    ['bash -c "(cd a; ls); ls"; ls', ['/a', '', '']],
    ['f() {\n  cd a\n}\nf\nls', ['/a']],
    ['case "$x" in\n  msys*)\n    cd a\n    ;;\nesac\nls', ['/a']],
    ['try { Push-Location a; ls } finally { Pop-Location }; ls', ['/a', '']],
    ['{ cd a; ls; }; ls', ['/a', '/a']],
    ['if (Test-Path x) { cd a; ls }; ls', ['/a', '/a']],
  ]) assert.deepEqual(dirs(command), want, command);
});

test('thousands of unclosed subshells parse without a copy of the nesting per command (#406)', () => {
  assert.equal(commandsWithDir(`${'( '.repeat(20_000)}${'ls;'.repeat(20_000)}`, '/r').length, 20_000);
});

test('a dependency or card command in a heredoc is text, after a keyword or not (#398)', () => {
  const heredoc = (body) => ({ name: 'Bash', input: { command: `git commit -F - <<'EOF'\nNotes\n\n${body}\nEOF` } });
  for (const body of ['npm install x', 'then npm install x', 'gh issue close 12', 'then gh issue close 12', 'claude plugin install swf', 'then claude plugin install swf']) {
    assert.deepEqual(matchRules(heredoc(body), HOME).map(([rule]) => rule), ['search'], body);
  }
});

test('a GitHub issue close counts without a result; a trigger label skips cd and variable setup', async () => {
  transcript('p/gh.jsonl', [bash('cd D:/src/app && S=/tmp/x; T="C:/my notes"; U="a b" gh issue close 12 --comment done')]);
  for (const c of ['A1="x" B2=3 pnpm add z', 'sudo A="x" pnpm add z', "timeout 60 npx A='x' pnpm add z"]) assert.equal(isDependencyCommand(c), true, c);
  assert.equal(isDependencyCommand('A="pnpm add z" node x.mjs'), false);
  const result = await scanRules({ projectsDir: projects, home: HOME });
  assert.equal(result.rules.leftovers.missed, 1);
  assert.equal(result.misses[0].trigger, 'gh issue close');
});

test('the report shows each rule with its rate and the misses, newest first', async () => {
  transcript('p/s3.jsonl', [bash('pnpm add a', ago(3))]);
  transcript('p/s4.jsonl', [call('Write', { file_path: 'D:/src/app/.gitignore' }, ago(1))]);
  const md = renderMarkdown(await scanRules({ projectsDir: projects, home: HOME }));
  assert.match(md, /\| deps \| 1 \| 1 \| 0 \| 0 \| 1 \| 0% \|/);
  assert.match(md, /\| ui \| 0 \| 0 \| 0 \| 0 \| 0 \| - \|/);
  assert.ok(md.indexOf('repo-config, missed') < md.indexOf('deps, missed'));
});

test('UI skill adoption: transcripts that edit a UI file, how many load a UI skill and how many before the edit, per repo', async () => {
  const skill = (name) => call('Skill', { skill: name });
  const inWorktree = (entry) => ({ ...entry, cwd: 'C:/work/acme/app/.claude/worktrees/ui-12' });
  transcript('p/first.jsonl', [skill('modern-web-guidance:modern-web-guidance'), call('Edit', { file_path: 'C:\\work\\acme\\app\\src\\App.tsx' })]);
  transcript('p/late.jsonl', [inWorktree(call('Edit', { file_path: 'C:/work/acme/app/.claude/worktrees/ui-12/src/a.css' })), skill('create-ui')]);
  transcript('p/never.jsonl', [{ ...call('Write', { file_path: 'C:/work/acme/site/index.html' }), cwd: 'C:/work/acme/site' }, skill('other-ui'), skill('create-ui-app')]);
  transcript('p/never/subagents/agent-a.jsonl', [call('MultiEdit', { file_path: 'src/b.vue' })]);
  transcript('p/no-ui.jsonl', [skill('modern-web-guidance'), call('Edit', { file_path: 'C:/work/acme/app/src/App.test.tsx' })]);
  const r = await scanRules({ projectsDir: projects, home: HOME });
  assert.deepEqual(r.uiSkill, {
    transcripts: 4,
    loaded: 2,
    loadedFirst: 1,
    subagents: { transcripts: 1, loaded: 0 },
    repos: { app: { transcripts: 3, loaded: 2 }, site: { transcripts: 1, loaded: 0 } },
  });
  const md = renderMarkdown(r);
  assert.match(md, /loaded in 2 of 4 UI-editing transcripts \(50%\), 1 before the first UI edit; subagents 0 of 1\./);
  assert.ok(md.indexOf('- app: 2 of 3') < md.indexOf('- site: 0 of 1'));
});

test('UI skill adoption skips pages written outside the repo and counts a Read of the skill file as a load', async () => {
  const scratch = 'C:\\Users\\dev\\AppData\\Local\\Temp\\claude\\s\\1\\scratchpad\\plan\\index.html';
  transcript('p/artifact.jsonl', [call('Write', { file_path: scratch }), call('Edit', { file_path: 'C:/work/acme/app/src/x.ts' })]);
  transcript('p/read.jsonl', [call('Read', { file_path: 'C:\\work\\acme\\app\\.claude\\skills\\create-ui\\SKILL.md' }), call('Edit', { file_path: 'C:/work/acme/app/src/App.tsx' })]);
  transcript('p/reads-other.jsonl', [call('Read', { file_path: 'C:/work/acme/app/.claude/skills/create-ui/references/visual-language.md' }), call('Edit', { file_path: 'C:/work/acme/app/src/B.tsx' })]);
  transcript('p/late-repo.jsonl', [call('Write', { file_path: scratch }), call('Edit', { file_path: 'C:/work/acme/app/src/C.tsx' }), call('Skill', { skill: 'create-ui' })]);
  const r = await scanRules({ projectsDir: projects, home: HOME });
  assert.deepEqual(r.uiSkill, { transcripts: 3, loaded: 2, loadedFirst: 1, subagents: { transcripts: 0, loaded: 0 }, repos: { app: { transcripts: 3, loaded: 2 } } });
  assert.equal(r.rules.ui.triggered, 4, 'the on-demand ui rule still triggers on the scratchpad page');
});

test('a subagent transcript copied into a continued session (same project, name and size) is scanned once; a same-named one of another size is not a copy', async () => {
  const entries = [call('Edit', { file_path: 'C:/work/acme/app/src/App.tsx' }), bash('pnpm add zod')];
  transcript('p/s1/subagents/agent-x.jsonl', entries);
  transcript('p/s2/subagents/agent-x.jsonl', entries);
  transcript('p/s2/subagents/agent-y.jsonl', entries);
  transcript('q/s3/subagents/agent-x.jsonl', entries);
  transcript('p/s4/subagents/agent-x.jsonl', [...entries, bash('pnpm add other')]);
  const r = await scanRules({ projectsDir: projects, home: HOME });
  assert.equal(r.transcriptCount, 4);
  assert.equal(r.rules.deps.triggered, 4);
  assert.equal(r.uiSkill.subagents.transcripts, 4);
});

// Refusal times are set against a fixed noon, so a run near midnight counts the same days.
const NOON = new Date().setHours(12, 0, 0, 0);
const before = (hours) => new Date(NOON - hours * 3600_000).toISOString();
const refusalLog = (lines) => {
  const hookDir = join(work, 'hooks');
  mkdirSync(hookDir, { recursive: true });
  writeFileSync(join(hookDir, 'end-of-turn-shape.log'), `${lines.join('\n')}\n`);
  return hookDir;
};
const installed = (version) => {
  mkdirSync(join(work, 'plugins'), { recursive: true });
  writeFileSync(join(work, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'swf@acme-market': [{ lastUpdated: before(24), version }] } }));
};

test("the report counts the end-of-turn report check's refusals by day and by check, and says when it has no log", async () => {
  const hookDir = refusalLog([`${before(1)} refused undated,no-ask-label`, `${before(1)} refused no-ask-label`]);
  const md = renderMarkdown(await scanRules({ projectsDir: projects, home: HOME, hookDir, now: NOON }));
  assert.ok(md.includes(`End-of-turn report check: 2 refusals (by day: ${localDate(new Date(NOON))} 2; by check: undated 1, no-ask-label 2).`), md);
  assert.doesNotMatch(md, /Logged by the installed/, 'no install record, so no count for the installed version');
  const none = await scanRules({ projectsDir: projects, home: HOME, hookDir: join(work, 'no-hooks'), now: NOON });
  assert.equal(none.endOfTurnRefusals, null);
  assert.doesNotMatch(renderMarkdown(none), /End-of-turn report check/);
});

test('a refusal log that starts inside the window is named, and a day with no refusals shows as 0', async () => {
  const start = before(50);
  let hookDir = refusalLog([`${start} refused undated`, `${before(1)} refused no-ask-label`]);
  const young = await scanRules({ projectsDir: projects, home: HOME, hookDir, now: NOON });
  assert.equal(young.endOfTurnRefusals.logStart, start);
  const day = (hours) => localDate(new Date(NOON - hours * 3600_000));
  assert.deepEqual(young.endOfTurnRefusals.byDay, { [day(50)]: 1, [day(26)]: 0, [day(0)]: 1 }, 'the quiet day between is counted, not dropped');
  assert.match(renderMarkdown(young), new RegExp(`The log starts ${start.slice(0, 16)}, inside the window, so the total grows until the window fills\\.`));

  hookDir = refusalLog([`${before(200)} allowed stop after the per-turn block cap: x`, `${before(2)} refused no-ask-label`]);
  const full = await scanRules({ projectsDir: projects, home: HOME, hookDir, now: NOON });
  assert.equal(full.endOfTurnRefusals.total, 1);
  assert.equal(full.endOfTurnRefusals.logStart, null);
  assert.equal(Object.keys(full.endOfTurnRefusals.byDay).length, 8, 'a full window lists all of its days');
  assert.doesNotMatch(renderMarkdown(full), /The log starts/);
});

test("refusals logged by the installed version are counted apart, so a session still on the old version's checks doesn't count", async () => {
  installed('0.9.0');
  const hookDir = refusalLog([
    `${before(200)} refused no-ask-label v0.9.0`,
    `${before(48)} refused no-ask-label`,
    `${before(30)} refused no-ask-label,undated v0.8.0`,
    `${before(5)} refused you-in-left-open v0.8.0`,
    `${before(5)} refused undated v0.9.0`,
    `${before(1)} refused undated,deferral v0.9.0`,
  ]);
  const r = await scanRules({ projectsDir: projects, home: HOME, hookDir, now: NOON });
  const refusals = r.endOfTurnRefusals;
  assert.equal(refusals.total, 5);
  assert.deepEqual(refusals.byCheck, { 'no-ask-label': 2, undated: 3, 'you-in-left-open': 1, deferral: 1 });
  assert.equal(refusals.sinceUpdate.at, r.sinceUpdate.at);
  assert.equal(refusals.sinceUpdate.version, '0.9.0');
  assert.equal(refusals.sinceUpdate.total, 2, 'the v0.8.0 refusal after the update ran the old checks');
  assert.deepEqual(refusals.sinceUpdate.byCheck, { undated: 2, deferral: 1 });
  const today = localDate(new Date(NOON));
  assert.ok(
    renderMarkdown(r).includes(`Logged by the installed 0.9.0 (updated ${r.sinceUpdate.at.slice(0, 16)}): 2 refusals (by day: ${localDate(new Date(NOON - 24 * 3600_000))} 0, ${today} 2; by check: undated 2, deferral 1).`),
    renderMarkdown(r),
  );
});

test('raw twg writes count unless their session logged a gap of the same form, and only the forms are reported', async () => {
  const update = 'twg jira workitem update --id PROJ-12 --customfield_10010 "Fix the login"';
  const form = 'twg jira workitem update --id <value> --<flag> <value>';
  const comment = 'twg jira workitem comment create --issue-id PROJ-12 --body "hi there" 2>&1';
  transcript('p/s1.jsonl', [
    bash(update),
    bash(comment),
    bash('twg jira workitem get PROJ-12 -o json'),
    bash('twg jira workitem transition --id PROJ-12'),
    bash('twg jira workitem create --help'),
    bash(`node ~/.claude/swf/bin/swf-card.mjs gap "set a field" --used '${update}'`),
    bash('node ~/.claude/swf/bin/swf-card.mjs close PROJ-12 done --reason x'),
  ]);
  transcript('p/s2/subagents/agent-1.jsonl', [bash(update)]);
  transcript('p/s1/subagents/agent-2.jsonl', [bash(update)]);
  transcript('p/s3.jsonl', [bash(update.replace('twg', 'C:/tools/TWG.EXE'))]);
  const gapsFile = join(work, 'gaps.jsonl');
  writeFileSync(gapsFile, `${JSON.stringify({ at: ago(1), session: 's1', need: 'set a field', command: form })}\nnot json\n`);
  const r = await scanRules({ projectsDir: projects, home: HOME, gapsFile });
  assert.deepEqual(r.rawTwgWrites, { total: 5, unlogged: 3, forms: { [form]: 2, 'twg jira workitem comment create --issue-id <value> --body <value>': 1 } });
  const line = renderMarkdown(r).split('\n').find((l) => l.startsWith('Raw twg writes'));
  assert.match(line, /^Raw twg writes, outside the verb scripts: 3 of 5 had no gap entry \(`twg jira workitem update/);
  for (const value of ['PROJ-12', 'customfield_10010', 'Fix the login', 'hi there']) {
    assert.ok(!line.includes(value), `the report holds ${value}`);
    assert.ok(!JSON.stringify(r.rawTwgWrites).includes(value), `the JSON holds ${value}`);
  }

  assert.deepEqual(r.directWrites, { total: 5, withVerb: 1, sinceUpdate: null });

  const unreadable = await scanRules({ projectsDir: projects, home: HOME, gapsFile: work });
  assert.equal(unreadable.rawTwgWrites.unlogged, null);
  assert.match(renderMarkdown(unreadable), /: 5, and the gap log couldn't be read/);
});

test('the CLI writes <local date>.json into --out, counts nothing in an empty projects folder, and exits 1 on a missing one, and 2 on a missing or bad value', () => {
  transcript('p/s5.jsonl', [bash('pnpm add a')]);
  const out = join(work, 'out');
  const run = runScript(SCRIPT, ['--projects', projects, '--out', out]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /On-demand rules, last 168h/);
  assert.equal(existsSync(join(out, `${localDate()}.json`)), true);
  assert.equal(JSON.parse(readFileSync(join(out, `${localDate()}.json`), 'utf8')).rules.deps.missed, 1);
  const none = join(work, 'none');
  mkdirSync(none);
  const empty = runScript(SCRIPT, ['--projects', none, '--out', out]);
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /^# On-demand rules, last 168h: 0 transcripts/);
  const gone = runScript(SCRIPT, ['--projects', join(work, 'gone'), '--out', join(work, 'gone-out')]);
  assert.equal(gone.status, 1);
  assert.match(gone.stderr, /^Scan failed: no projects folder at .*gone/);
  assert.equal(gone.stdout, '');
  assert.equal(existsSync(join(work, 'gone-out')), false);
  for (const [args, why] of [[['--hours', '0'], /^--hours needs a positive number/], [['--hours'], /^--hours needs a value/], [['--out'], /^--out needs a value/]]) {
    const r = runScript(SCRIPT, args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, why);
  }
});

test('direct Jira and Bitbucket writes are counted by whether a verb does them, and again since the update', async () => {
  const start = (at) => ({ type: 'user', timestamp: at, message: { content: 'go' } });
  const comment = 'twg jira workitem comment create --issue-id APP-12 --body x';
  transcript('p/old.jsonl', [start(ago(30)), bash(comment), bash(comment)]);
  transcript('p/new.jsonl', [start(ago(5)), bash('twg bb pull-requests decline 12'), bash('twg confluence content create --space-id 42')]);
  transcript('p/new/subagents/agent-1.jsonl', [start(ago(4)), bash('twg bb pull-requests merge 12')]);
  transcript('p/quiet.jsonl', [start(ago(5)), bash('twg jira workitem get APP-12')]);
  mkdirSync(join(work, 'plugins'));
  writeFileSync(join(work, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'swf@acme-market': [{ lastUpdated: ago(12) }] } }));
  const r = await scanRules({ projectsDir: projects, home: HOME, gapsFile: join(work, 'gaps.jsonl') });
  assert.equal(r.rawTwgWrites.total, 5);
  assert.deepEqual(r.directWrites, { total: 4, withVerb: 3, sinceUpdate: { sessions: 2, total: 2, withVerb: 1 } });
  assert.match(renderMarkdown(r), /^Direct Jira and Bitbucket writes: 4, and a verb does 3 of them\. In the 2 sessions started since the update: 2, and a verb does 1\.$/m);
});
