import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main as openItems } from '../bin/swf-open-items.mjs';
import { main } from '../bin/swf-token-findings.mjs';
import { planLogPath } from '../bin/upkeep-plan.mjs';
import { runScript } from './fixtures/run-script.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-token-findings.mjs');
let dir;
let env;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-token-findings-'));
  env = { SWF_CONFIG: join(dir, 'config.json') };
  configure({ plan: { weeklyTokens: 100_000_000 } });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const configure = (config) => writeFileSync(env.SWF_CONFIG, JSON.stringify(config));
const finding = (name, tokens, when = { once: true }) => ({ label: `tokens: ${name}`, text: `Fix ${name}.`, tokens, ...when });

function run(findings) {
  const out = [];
  const errors = [];
  const code = main([], () => (typeof findings === 'string' ? findings : JSON.stringify(findings)), (s) => out.push(s), (s) => errors.push(s), env);
  return { code, out: out.join('\n'), err: errors.join('\n') };
}

test('a finding at or just above 1% of the weekly limit is reported as a percent, and one just below is not mentioned', () => {
  const { code, out } = run([finding('above', [1_010_000]), finding('exact', [1_000_000]), finding('below', [999_999])]);
  assert.equal(code, 0);
  assert.equal(
    out,
    '2 token findings at or over 1% of the weekly limit.\n' +
      '- [tokens: above] Fix above. (cost about 1% of the weekly limit, once)\n' +
      '- [tokens: exact] Fix exact. (cost about 1% of the weekly limit, once)',
  );
});

test('a saving counts for a week at the rate its days show', () => {
  const { out } = run([finding('daily', [200_000], { days: 1 }), finding('weekly', [200_000], { days: 7 })]);
  assert.match(out, /\[tokens: daily\] Fix daily\. \(about 1\.4% of the weekly limit each week\)/);
  assert.doesNotMatch(out, /tokens: weekly/);
});

test('small repeats are added together before the minimum is applied', () => {
  assert.match(run([finding('reruns', [300_000])]).out, /^No token finding/);
  assert.match(run([finding('reruns', [300_000, 300_000, 300_000, 300_000])]).out, /\[tokens: reruns\] .*about 1\.2%/);
});

test('with no measurement a finding keeps an unknown share, unless it saves nothing', () => {
  configure({});
  const { code, out } = run([finding('unmeasured', [5]), finding('no saving', [0])]);
  assert.equal(code, 0);
  assert.match(out, /^1 token finding, not checked against the 1% minimum: the size of the weekly limit is unknown/);
  assert.match(out, /\[tokens: unmeasured\] Fix unmeasured\. \(share of the weekly limit unknown\)$/);
  assert.doesNotMatch(out, /no saving|about/);
});

test('a measured upkeep run sets the size of the limit when the config does not', () => {
  configure({});
  mkdirSync(dirname(planLogPath(env)), { recursive: true });
  writeFileSync(planLogPath(env), `${JSON.stringify({ window: 'weekly', rise: 2, weighted: 10_000_000 })}\n`);
  assert.match(run([finding('big', [10_000_000])]).out, /\[tokens: big\] .*about 2%/);
  assert.match(run([finding('small', [4_000_000])]).out, /^No token finding/);
});

test('a night with nothing to report is one line', () => {
  assert.equal(run([]).out, 'No token finding reaches 1% of the weekly limit.');
  assert.equal(run([finding('small', [10])]).out, 'No token finding reaches 1% of the weekly limit.');
});

test('maintenance.tokenMinPercent moves the minimum, and a value that is not a percent is refused', () => {
  const plan = { weeklyTokens: 100_000_000 };
  configure({ plan, maintenance: { tokenMinPercent: 5 } });
  assert.equal(run([finding('four', [4_000_000])]).out, 'No token finding reaches 5% of the weekly limit.');
  configure({ plan, maintenance: { tokenMinPercent: 0 } });
  assert.match(run([finding('tiny', [10])]).out, /under 0\.1% of the weekly limit/);
  for (const bad of ['1', -1, 101]) {
    configure({ plan, maintenance: { tokenMinPercent: bad } });
    const { code, err } = run([]);
    assert.equal(code, 1);
    assert.match(err, /maintenance\.tokenMinPercent must be a percent/);
  }
});

test('empty input, or a finding the tool cannot measure, is refused, not dropped', () => {
  const cases = [
    ['', /not valid JSON/],
    ['{', /not valid JSON/],
    ['{}', /must be a JSON array/],
    [[{ ...finding('x', [1]), label: 'worktrees: x' }], /finding 1: label must start with "tokens: "/],
    [[{ ...finding('x', [1]), text: ' ' }], /text must say/],
    [[finding('x', [])], /tokens must list/],
    [[finding('x', ['$3'])], /tokens must list/],
    [[finding('x', [42.5])], /tokens must list weighted tokens, never dollars/],
    [[finding('x', [1], {})], /either days/],
    [[finding('x', [1], { days: 0 })], /either days/],
    [[finding('x', [1], { days: 1, once: true })], /either days/],
    [[finding('x', [1]), finding('X', [1])], /finding 2: "tokens: X" is listed twice/],
    [[finding('a b', [1]), finding('a  b', [1])], /finding 2: "tokens: a  b" is listed twice/],
  ];
  for (const [input, message] of cases) {
    const { code, out, err } = run(input);
    assert.equal(code, 2, String(message));
    assert.match(err, message);
    assert.equal(out, '');
  }
});

test('an open token item that falls below the minimum closes, and other steps\' items stay open', () => {
  const night = (date, text) => {
    const out = [];
    assert.equal(openItems(['--date', date, '--home', dir], text, (s) => out.push(s), undefined, env), 0);
    return out.join('\n');
  };
  const others = '\n- [worktrees: ignored files app/w1] .env\n- [processes: node 41] kept\n- [branches: unmerged app/x] 3 commits';
  assert.match(night('2026-12-08', run([finding('reruns', [2_000_000])]).out + others), /\[tokens: reruns\]/);
  const next = night('2026-12-09', run([finding('reruns', [200_000])]).out + others);
  assert.doesNotMatch(next, /tokens: reruns/);
  assert.match(next, /1 item from earlier nights cleared/);
  for (const label of ['worktrees: ignored files app/w1', 'processes: node 41', 'branches: unmerged app/x']) assert.ok(next.includes(`${label} (since 12-08)`), label);
});

test('the CLI reads findings on stdin', () => {
  const result = runScript(SCRIPT, [], { env: { ...process.env, ...env }, input: JSON.stringify([finding('big', [3_000_000])]) });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\[tokens: big\] .*about 3%/);
});
