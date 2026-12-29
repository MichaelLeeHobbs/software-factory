#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exitTable, globToRegExp, isMain } from './swf-cli.mjs';

export { BITBUCKET_CI_WAIT_DEFAULT } from './swf-wait-bitbucket-logic.mjs';
import { BITBUCKET_CI_WAIT_DEFAULT } from './swf-wait-bitbucket-logic.mjs';

const EXIT = exitTable({ ok: 0, notFound: 1, usage: 2 });
export const GITHUB_CI_WAIT_DEFAULT = 'gh pr checks <n> --watch --fail-fast';

const HEADING = /^##\s+Factory profile\s*$/i;
const FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
const SLUG = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const JIRA_KEY = /^[A-Z][A-Z0-9_]+$/;
const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._\/-]*$/;

const KEYS = {
  tracker: 'tracker',
  host: 'host',
  finish: 'finish',
  'main deploys': 'mainDeploys',
  merge: 'merge',
  pace: 'pace',
  'risk gate': 'riskGate',
  'ci wait': 'ciWait',
  'changed tests': 'changedTests',
  review: 'review',
  verify: 'verify',
  'seed data': 'seedData',
  benches: 'benches',
  load: 'load',
  'max parallel': 'maxParallel',
  builders: 'builders',
  'max builders': 'maxBuilders',
  generated: 'generated',
  'batch notes': 'batchNotes',
  'base branch': 'baseBranch',
  'ready status': 'readyStatus',
  size: 'size',
  sizes: 'sizes',
};

const REPEATABLE = new Set(['generated']);
const GENERATED_SEP = ' -> ';

const PLACEHOLDER = {
  tracker: 'tracker: jira <PROJECT>',
  host: 'host: <bitbucket <workspace>/<repo> | github [<owner>/<repo>]>',
  ciWait: 'ci wait: <command that waits for PR <n>\'s checks, or none>',
};

function normalizeKey(raw) {
  return raw.trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
}

function parseTracker(value) {
  if (value === 'github-issues') return { tracker: { kind: 'github-issues', adapter: 'swf:github-issues' } };
  const [kind, key, ...rest] = value.split(/\s+/);
  if (kind === 'jira' && key && rest.length === 0) {
    if (JIRA_KEY.test(key)) return { tracker: { kind: 'jira', project: key, adapter: 'swf:jira' } };
    return {
      error: `\`${key}\` is not a Jira project key (uppercase letters, digits, underscore; starts with a letter)`,
      fix: JIRA_KEY.test(key.toUpperCase()) ? `tracker: jira ${key.toUpperCase()}` : PLACEHOLDER.tracker,
    };
  }
  return { error: 'must be `jira <PROJECT>` or `github-issues`', fix: PLACEHOLDER.tracker };
}

function parseHost(value) {
  const [kind, slug, ...rest] = value.split(/\s+/);
  if (kind === 'bitbucket' && slug && SLUG.test(slug) && rest.length === 0) {
    return { host: { kind: 'bitbucket', repo: slug, adapter: 'swf:bitbucket' } };
  }
  if (kind === 'github' && rest.length === 0 && (!slug || SLUG.test(slug))) {
    return { host: { kind: 'github', repo: slug ?? null, adapter: 'swf:github' } };
  }
  return { error: 'must be `bitbucket <workspace>/<repo>` or `github [<owner>/<repo>]`', fix: PLACEHOLDER.host };
}

const FINISH = { jira: ['done', 'review'], 'github-issues': ['closed'] };
const DEPLOYS = ['prod', 'staging', 'none'];
const MERGE = ['open', 'gated'];
const PACE = ['careful', 'fast'];
const RISK_GATE = ['ask', 'note'];
const LOAD = ['light', 'heavy', 'very heavy'];
const BUILDERS = ['isolated', 'shared'];
const DEFAULT_SIZES = ['S', 'M', 'L'];
const SIZE_TOKEN = /^[A-Z0-9]+$/;
const FIELD_ID = /^[A-Za-z0-9_.-]+$/;
const LABEL_PREFIX = /^[A-Za-z0-9_.:-]+$/;

function parseSize(value, trackerKind) {
  const [kind, arg, ...rest] = value.split(/\s+/);
  if (kind === 'field' && arg && rest.length === 0 && FIELD_ID.test(arg)) {
    if (trackerKind === 'github-issues') {
      return { error: '`size: field` needs a Jira field; GitHub issues have none, so use `size: label <prefix>*`', fix: 'size: label size-*' };
    }
    return { size: { kind: 'field', field: arg } };
  }
  if (kind === 'label' && arg && rest.length === 0 && arg.endsWith('*') && LABEL_PREFIX.test(arg.slice(0, -1))) {
    return { size: { kind: 'label', prefix: arg.slice(0, -1) } };
  }
  return { error: '`size` must be `field <field id>` or `label <prefix>*`', fix: trackerKind === 'jira' ? null : 'size: label size-*' };
}

function parseSizes(value) {
  const tokens = value.split(/\s+/);
  const upper = tokens.map((t) => t.toUpperCase());
  const unique = [...new Set(upper)];
  const fix = unique.length >= 2 ? `sizes: ${unique.join(' ')}` : null;
  if (!upper.every((t) => SIZE_TOKEN.test(t))) return { error: '`sizes` lists size names of letters and digits, smallest first, split by spaces', fix: null };
  if (unique.length < 2) return { error: '`sizes` needs two sizes or more, smallest first', fix: null };
  if (tokens.some((t, i) => t !== upper[i])) return { error: '`sizes` are written in capitals', fix };
  if (unique.length !== upper.length) return { error: '`sizes` lists each size once', fix };
  return { sizes: upper };
}

function parseGenerated(value) {
  const at = value.indexOf(GENERATED_SEP);
  let path = (at < 0 ? value : value.slice(0, at)).trim().replaceAll('\\', '/');
  const command = at < 0 ? '' : value.slice(at + GENERATED_SEP.length).trim();
  const problems = [];
  if (!path || !command) problems.push('`generated` must be `<path or glob> -> <command that regenerates it>`');
  if (path.startsWith('/')) {
    const relative = path.replace(/^\/+/, '');
    problems.push(`\`generated\` paths are repo-relative: \`${relative}\`, not \`${path}\``);
    path = relative;
  }
  if (path.endsWith('/')) {
    problems.push(`\`${path}\` names a folder and matches no file; write \`${path}**\``);
    path += '**';
  }
  const text = `generated: ${path || '<path or glob>'} -> ${command || '<command that regenerates it>'}`;
  return problems.length ? { problems, text } : { entry: { path, command }, text };
}

// Paths are repo-relative with forward slashes; `*` and `?` stay inside one folder, `**` crosses folders.
export function matchesGenerated(path, generated) {
  const p = path.replace(/\\/g, '/').replace(/^\.\//, '');
  return generated.find((g) => globToRegExp(g.path.replace(/^\.\//, '')).test(p)) ?? null;
}

function findBlock(lines) {
  let fence = null;
  let headingAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (isClose(line, fence)) fence = null;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open) {
      if (headingAt >= 0) {
        const start = i + 1;
        for (let j = start; j < lines.length; j++) {
          if (isClose(lines[j], open[1])) return { headingLine: headingAt + 1, start, end: j };
        }
        return { headingLine: headingAt + 1, error: { line: i + 1, message: 'the profile\'s fenced block is never closed' } };
      }
      fence = open[1];
      continue;
    }
    if (headingAt >= 0 && /^#{1,2}\s/.test(line)) {
      return { headingLine: headingAt + 1, error: { line: headingAt + 1, message: 'no fenced block under `## Factory profile`' } };
    }
    if (HEADING.test(line)) headingAt = i;
  }
  if (headingAt >= 0) {
    return { headingLine: headingAt + 1, error: { line: headingAt + 1, message: 'no fenced block under `## Factory profile`' } };
  }
  return null;
}

function isClose(line, opener) {
  const t = line.trim();
  return t.length >= opener.length && t === opener[0].repeat(t.length);
}

// `firstLine` is the 1-based file line of the block's first line; `remoteUrl` only feeds proposals.
export function parseBlock(text, { firstLine = 1, remoteUrl = null } = {}) {
  const lines = Array.isArray(text) ? text : text.split(/\r?\n/);
  const errors = [];
  const seen = new Map();
  const values = {};
  const fixes = new Map();
  const kept = [];
  const typos = new Map();
  const missingFix = (key) => {
    if (typos.has(key)) return typos.get(key);
    if (key === 'host') return hostLineFromRemote(remoteUrl) ?? PLACEHOLDER.host;
    if (key === 'tracker') return PLACEHOLDER.tracker;
    if (key === 'ci wait') return PLACEHOLDER.ciWait;
    return null;
  };

  lines.forEach((raw, idx) => {
    const line = raw.trim();
    const lineNo = firstLine + idx;
    if (!line) return;
    const colon = line.indexOf(':');
    if (colon < 0) {
      errors.push({ line: lineNo, message: `\`${line}\` is not a \`key: value\` line` });
      return;
    }
    const rawKey = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    const known = Object.hasOwn(KEYS, rawKey) ? rawKey : null;
    if (!known) {
      const guess = normalizeKey(rawKey);
      const msg = Object.hasOwn(KEYS, guess)
        ? `unknown key \`${rawKey}\`; did you mean \`${guess}\`?`
        : `unknown key \`${rawKey}\`; keys are ${Object.keys(KEYS).map((k) => `\`${k}\``).join(', ')}`;
      errors.push({ line: lineNo, key: rawKey, message: msg });
      if (Object.hasOwn(KEYS, guess) && value && !typos.has(guess)) typos.set(guess, `${guess}: ${value}`);
      return;
    }
    if (seen.has(known) && !REPEATABLE.has(known)) {
      errors.push({ line: lineNo, key: known, message: `\`${known}\` repeats line ${seen.get(known)}; keep one` });
      return;
    }
    if (!seen.has(known)) seen.set(known, lineNo);
    if (!value) {
      errors.push({ line: lineNo, key: known, message: `\`${known}\` has no value` });
      kept.push({ key: known, text: null });
      if (!REPEATABLE.has(known)) fixes.set(known, missingFix(known));
      return;
    }
    if (REPEATABLE.has(known)) {
      const { entry, problems, text } = parseGenerated(value);
      if (entry) (values[known] ??= []).push(entry);
      for (const message of problems ?? []) errors.push({ line: lineNo, key: known, message });
      kept.push({ key: known, text });
      return;
    }
    values[known] = { value, line: lineNo };
    kept.push({ key: known, text: `${known}: ${value}` });
  });

  for (const [key, text] of typos) {
    if (!seen.has(key) && key !== 'tracker' && key !== 'host') kept.push({ key, text });
  }

  const profile = {};
  const defaulted = [];
  const notes = [];

  if (values.tracker) {
    const r = parseTracker(values.tracker.value);
    if (r.error) {
      errors.push({ line: values.tracker.line, key: 'tracker', message: r.error });
      fixes.set('tracker', r.fix);
    } else profile.tracker = r.tracker;
  }
  if (values.host) {
    const r = parseHost(values.host.value);
    if (r.error) {
      errors.push({ line: values.host.line, key: 'host', message: r.error });
      fixes.set('host', hostLineFromRemote(remoteUrl) ?? r.fix);
    } else profile.host = r.host;
  }
  if (!seen.has('host')) {
    if (!typos.has('host')) errors.push({ key: 'host', message: '`host` is required' });
    fixes.set('host', missingFix('host'));
  }
  const hostKind = profile.host?.kind ?? parseRemote(remoteUrl)?.kind;
  if (!seen.has('tracker')) {
    if (!typos.has('tracker')) errors.push({ key: 'tracker', message: '`tracker` is required' });
    fixes.set('tracker', typos.get('tracker') ?? (hostKind === 'github' ? 'tracker: github-issues' : PLACEHOLDER.tracker));
  }
  if (profile.tracker?.kind === 'github-issues' && profile.host && profile.host.kind !== 'github') {
    errors.push({
      line: values.tracker.line,
      key: 'tracker',
      message: '`github-issues` lives in a GitHub repo, so it needs `host: github`',
    });
    fixes.set('tracker', PLACEHOLDER.tracker);
  }
  if (profile.host?.kind === 'github' && profile.host.repo === null) {
    notes.push('host repo not declared; adapters resolve it with `gh repo view`');
  }

  const trackerKind = profile.tracker?.kind;
  if (values.finish) {
    const v = values.finish.value;
    const allowed = trackerKind ? FINISH[trackerKind] : [...FINISH.jira, ...FINISH['github-issues']];
    if (allowed.includes(v)) profile.finish = v;
    else {
      const msg = trackerKind
        ? `\`finish\` on ${trackerKind} must be ${allowed.map((a) => `\`${a}\``).join(' or ')}`
        : '`finish` must be `done` or `review` (Jira) or `closed` (GitHub issues)';
      errors.push({ line: values.finish.line, key: 'finish', message: msg });
      fixes.set('finish', trackerKind ? `finish: ${allowed[0]}` : null);
    }
  } else if (trackerKind) {
    profile.finish = FINISH[trackerKind][0];
    defaulted.push('finish');
  }

  if (values['main deploys']) {
    const v = values['main deploys'].value;
    if (DEPLOYS.includes(v)) profile.mainDeploys = v;
    else {
      errors.push({ line: values['main deploys'].line, key: 'main deploys', message: '`main deploys` must be `prod`, `staging` or `none`' });
      fixes.set('main deploys', 'main deploys: none');
    }
  } else {
    profile.mainDeploys = 'none';
    defaulted.push('main deploys');
  }

  if (values.merge) {
    const v = values.merge.value;
    if (MERGE.includes(v)) profile.merge = v;
    else {
      errors.push({ line: values.merge.line, key: 'merge', message: '`merge` must be `open` or `gated`' });
      fixes.set('merge', 'merge: open');
    }
  } else {
    profile.merge = 'open';
    defaulted.push('merge');
  }

  if (values.pace) {
    const v = values.pace.value;
    if (!PACE.includes(v)) {
      errors.push({ line: values.pace.line, key: 'pace', message: '`pace` must be `careful` or `fast`' });
      fixes.set('pace', 'pace: careful');
    } else if (v === 'fast' && profile.merge === 'gated') {
      errors.push({ line: values.pace.line, key: 'pace', message: '`pace: fast` merges without a yes per change, which `merge: gated` forbids; keep one' });
      fixes.set('pace', 'pace: careful');
    } else profile.pace = v;
  } else {
    profile.pace = 'careful';
    defaulted.push('pace');
  }

  if (values['risk gate']) {
    const v = values['risk gate'].value;
    if (RISK_GATE.includes(v)) profile.riskGate = v;
    else {
      errors.push({ line: values['risk gate'].line, key: 'risk gate', message: '`risk gate` must be `ask` or `note`' });
      fixes.set('risk gate', 'risk gate: ask');
    }
  } else {
    profile.riskGate = 'ask';
    defaulted.push('risk gate');
  }

  if (values['ci wait']) {
    const v = values['ci wait'].value;
    if (v !== 'none' && /^none\b/i.test(v)) {
      errors.push({
        line: values['ci wait'].line,
        key: 'ci wait',
        message: '`ci wait: none` takes nothing after `none`, or it is run as a command; give the reason in prose under the block',
      });
      fixes.set('ci wait', 'ci wait: none');
    } else profile.ciWait = v;
  } else if (!seen.has('ci wait')) {
    const fallback = { github: GITHUB_CI_WAIT_DEFAULT, bitbucket: BITBUCKET_CI_WAIT_DEFAULT }[hostKind] ?? null;
    if (fallback) {
      profile.ciWait = fallback;
      defaulted.push('ci wait');
    }
  }

  if (values.review) profile.review = values.review.value;
  else if (!seen.has('review')) {
    profile.review = 'default';
    defaulted.push('review');
  }

  for (const key of ['verify', 'seed data', 'benches', 'changed tests']) {
    if (values[key]) profile[KEYS[key]] = values[key].value;
    else if (!seen.has(key)) profile[KEYS[key]] = null;
  }

  profile.load = null;
  if (values.load) {
    if (LOAD.includes(values.load.value)) profile.load = values.load.value;
    else {
      errors.push({ line: values.load.line, key: 'load', message: '`load` must be `light`, `heavy` or `very heavy`' });
      fixes.set('load', null);
    }
  }

  profile.maxParallel = null;
  if (values['max parallel']) {
    const v = values['max parallel'].value;
    if (/^[1-9]\d*$/.test(v)) profile.maxParallel = Number(v);
    else {
      errors.push({ line: values['max parallel'].line, key: 'max parallel', message: '`max parallel` must be a whole number, 1 or more' });
      fixes.set('max parallel', null);
    }
  }

  if (values.builders) {
    if (BUILDERS.includes(values.builders.value)) profile.builders = values.builders.value;
    else {
      errors.push({ line: values.builders.line, key: 'builders', message: '`builders` must be `isolated` or `shared`' });
      fixes.set('builders', 'builders: isolated');
    }
  } else {
    profile.builders = 'isolated';
    defaulted.push('builders');
  }

  profile.maxBuilders = null;
  if (values['max builders']) {
    const v = values['max builders'].value;
    if (/^[1-9]\d*$/.test(v)) profile.maxBuilders = Number(v);
    else {
      errors.push({ line: values['max builders'].line, key: 'max builders', message: '`max builders` must be a whole number, 1 or more' });
      fixes.set('max builders', null);
    }
  }

  profile.generated = values.generated ?? [];
  profile.batchNotes = values['batch notes']?.value ?? null;

  profile.baseBranch = null;
  if (values['base branch']) {
    const v = values['base branch'].value;
    // A remote or full ref (`origin/next`, `refs/heads/next`) would be looked up as `origin/origin/next` and miss.
    if (BRANCH.test(v) && !/\.\.|\/\/|@\{|\.lock$|\/$|^\/|\.$|^HEAD$|^(refs|origin|upstream|remotes)\//.test(v)) profile.baseBranch = v;
    else {
      errors.push({ line: values['base branch'].line, key: 'base branch', message: '`base branch` must be one branch name as origin names it, such as `next` (not `origin/next`)' });
      fixes.set('base branch', null);
    }
  }

  profile.readyStatus = null;
  if (values['ready status']) {
    if (trackerKind === 'github-issues') {
      errors.push({
        line: values['ready status'].line,
        key: 'ready status',
        message: 'GitHub issues have no status column; the `plan-ready` label is their ready state, so drop `ready status`',
      });
      fixes.set('ready status', null);
    } else profile.readyStatus = values['ready status'].value;
  }

  profile.size = null;
  if (values.size) {
    const r = parseSize(values.size.value, trackerKind);
    if (r.error) {
      errors.push({ line: values.size.line, key: 'size', message: r.error });
      fixes.set('size', r.fix);
    } else profile.size = r.size;
  }

  if (values.sizes) {
    const r = parseSizes(values.sizes.value);
    if (r.error) {
      errors.push({ line: values.sizes.line, key: 'sizes', message: r.error });
      fixes.set('sizes', r.fix);
    } else profile.sizes = r.sizes;
  } else {
    profile.sizes = [...DEFAULT_SIZES];
    defaulted.push('sizes');
  }

  if (errors.length) {
    return { ok: false, errors, proposal: buildProposal(kept, fixes) };
  }
  return { ok: true, profile: { ...profile, defaulted, notes } };
}

function buildProposal(kept, fixes) {
  const order = ['tracker', 'host'];
  const out = [];
  const used = new Set();
  for (const key of order) {
    const fix = fixes.get(key);
    const line = fix ?? kept.find((k) => k.key === key)?.text;
    if (line) out.push(line);
    used.add(key);
  }
  for (const k of kept) {
    if (REPEATABLE.has(k.key) && !fixes.has(k.key)) {
      if (k.text) out.push(k.text);
      continue;
    }
    if (used.has(k.key)) continue;
    used.add(k.key);
    if (fixes.has(k.key)) {
      if (fixes.get(k.key)) out.push(fixes.get(k.key));
    } else if (k.text) out.push(k.text);
  }
  for (const [key, fix] of fixes) {
    if (!used.has(key) && fix) out.push(fix);
  }
  return section(out);
}

function section(lines) {
  return ['## Factory profile', '', '```', ...lines, '```', ''].join('\n');
}

export function parseRemote(url) {
  if (!url) return null;
  const m =
    /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i.exec(url.trim()) ??
    /^(?:[^@/]+@)?([^/:]+):(.+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!m) return null;
  const host = m[1].toLowerCase();
  const slug = m[2].replace(/^\/+/, '');
  if (!SLUG.test(slug)) return null;
  if (host === 'github.com' || host === 'ssh.github.com') return { kind: 'github', repo: slug };
  if (['bitbucket.org', 'ssh.bitbucket.org', 'altssh.bitbucket.org'].includes(host)) return { kind: 'bitbucket', repo: slug };
  return null;
}

function hostLineFromRemote(url) {
  const r = parseRemote(url);
  return r ? `host: ${r.kind} ${r.repo}` : null;
}

export function proposeProfile(remoteUrl) {
  const r = parseRemote(remoteUrl);
  return section([r?.kind === 'github' ? 'tracker: github-issues' : PLACEHOLDER.tracker, hostLineFromRemote(remoteUrl) ?? PLACEHOLDER.host]);
}

export function parseProfile(text, { remoteUrl = null, fileName = 'CLAUDE.md' } = {}) {
  const lines = text.split(/\r?\n/);
  const block = findBlock(lines);
  if (!block) {
    return {
      ok: false,
      errors: [{ message: `no \`## Factory profile\` section in ${fileName}` }],
      proposal: proposeProfile(remoteUrl),
    };
  }
  if (block.error) return { ok: false, errors: [block.error], proposal: proposeProfile(remoteUrl) };
  return parseBlock(lines.slice(block.start, block.end), { firstLine: block.start + 1, remoteUrl });
}

// The products a profile reaches through twg, in a fixed order: `jira` for its tracker, `bitbucket` for its host.
export const twgProducts = (profile) => [profile?.tracker?.kind === 'jira' && 'jira', profile?.host?.kind === 'bitbucket' && 'bitbucket'].filter(Boolean);

export function git(dir, args, { timeout, env } = {}) {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout, env: env && { ...process.env, ...env } }).trim();
  } catch {
    return null;
  }
}

export const SOURCES = ['CLAUDE.md', 'AGENTS.md'];

// `read(name)` returns a root file's text, or null when it doesn't exist.
function pickSource(read, remoteUrl) {
  const present = [];
  for (const source of SOURCES) {
    const text = read(source);
    if (text === null) continue;
    present.push(source);
    if (findBlock(text.split(/\r?\n/))) return { found: true, source, ...parseProfile(text, { remoteUrl, fileName: source }) };
  }
  return { found: false, source: present[0] ?? 'CLAUDE.md', present };
}

const repoRoot = (repoDir) => {
  const dir = resolve(repoDir);
  return resolve(git(dir, ['rev-parse', '--show-toplevel']) ?? dir);
};

// Root is the git toplevel of repoDir (repoDir itself outside git). The first of SOURCES holding a
// `## Factory profile` heading is read; with none, `source` is the file a proposal should go into.
const workingSource = (root, remoteUrl) => pickSource((name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : null), remoteUrl);

export function readProfile(repoDir = process.cwd()) {
  const root = repoRoot(repoDir);
  const remoteUrl = git(root, ['config', '--get', 'remote.origin.url']);
  const picked = workingSource(root, remoteUrl);
  const { found, present, ...result } = picked;
  if (found) return { root, file: join(root, result.source), ...result };
  const message = present.length
    ? `no \`## Factory profile\` section in ${present.join(' or ')}`
    : `no CLAUDE.md or AGENTS.md at the repo root (${root})`;
  return { root, source: result.source, file: join(root, result.source), ok: false, missing: true, errors: [{ message }], proposal: proposeProfile(remoteUrl) };
}

export const originDefault = (root) => (git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']) ?? '').replace(/^origin\//, '') || null;

// The profile's `base branch`, or null when the profile doesn't set one or can't be read. `origin` reads it
// as readOriginProfile does, with `fetch` passed on.
export function profiledBase(repoDir = process.cwd(), { origin = false, fetch = false } = {}) {
  const read = origin ? readOriginProfile(repoDir, { fetch }) : readProfile(repoDir);
  return (read.ok && read.profile.baseBranch) || null;
}

// The branch work starts from and merges into: the profile's `base branch`, else origin's default branch; null
// when neither is known.
export function baseBranch(repoDir = process.cwd(), opts = {}) {
  return profiledBase(repoDir, opts) ?? originDefault(repoRoot(repoDir));
}

export const GATE_KEYS = { merge: 'merge', pace: 'pace', riskGate: 'risk gate', mainDeploys: 'main deploys', ciWait: 'ci wait', changedTests: 'changed tests', review: 'review' };
// Least to most strict; a change's own profile may move these toward strict, never away.
const STRICTNESS = { merge: ['open', 'gated'], pace: ['fast', 'careful'], riskGate: ['note', 'ask'], mainDeploys: ['none', 'staging', 'prod'] };
const DEFAULT_GATE = { merge: 'open', pace: 'careful', riskGate: 'ask', mainDeploys: 'none', changedTests: null };
const CLOSED_GATE = { merge: 'gated', pace: 'careful', riskGate: 'ask', mainDeploys: 'prod', changedTests: null };

const gateOf = (profile) => Object.fromEntries(Object.keys(GATE_KEYS).map((k) => [k, profile[k] ?? null]));
const stricter = (key, a, b) => (STRICTNESS[key].indexOf(b) > STRICTNESS[key].indexOf(a) ? b : a);

const NO_PROMPT = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

// Fetches origin's `branch` into refs/remotes/origin/<branch>, never prompting for credentials. False when it couldn't.
export const fetchBranch = (root, branch) => git(root, ['fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { timeout: 60_000, env: NO_PROMPT }) !== null;

export class Unreadable extends Error {}

// A root file at a commit, or null when absent. Anything but a regular file (a symlink) may not hold what
// the working tree shows, so it throws, as does a read that fails.
export function fileAt(root, rev, name) {
  const entry = git(root, ['ls-tree', rev, '--', name]);
  if (entry === null) throw new Unreadable(`couldn't list ${name} on ${rev}`);
  if (!entry) return null;
  if (!/^1006[0-7]{2} blob /.test(entry)) throw new Unreadable(`${name} on ${rev} is not a regular file`);
  const text = git(root, ['cat-file', 'blob', `${rev}:${name}`]);
  if (text === null) throw new Unreadable(`couldn't read ${name} on ${rev}`);
  return text;
}

const profileAtRev = (root, rev, remoteUrl) => pickSource((name) => fileAt(root, rev, name), remoteUrl);

// The profile as committed at `rev`, never the working tree, for a check a change must not loosen by
// editing the profile it is judged by. Not ok when the commit, the file or its profile can't be read.
export function readProfileAt(repoDir, rev) {
  const root = repoRoot(repoDir);
  const commit = rev.startsWith('-') ? null : git(root, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
  const fail = (message, extra = {}) => ({ root, rev, commit, found: false, ok: false, errors: [{ message }], ...extra });
  if (!commit) return fail(`no commit \`${rev}\``);
  let read;
  try {
    read = profileAtRev(root, commit, git(root, ['config', '--get', 'remote.origin.url']));
  } catch (e) {
    if (e instanceof Unreadable) return fail(e.message);
    throw e;
  }
  const { found, present, ...result } = read;
  if (!found) {
    return fail(present.length ? `no \`## Factory profile\` section in ${present.join(' or ')} on ${rev}` : `no CLAUDE.md or AGENTS.md on ${rev}`, { source: result.source });
  }
  return { root, rev, commit, found, ...result };
}

// origin's default branch, asking origin itself (read-only) when the checkout has no origin/HEAD and `ask` is set.
function remoteDefault(root, ask) {
  const known = originDefault(root);
  if (known) return { branch: known };
  if (!ask) return { error: 'the checkout has no origin/HEAD' };
  const out = git(root, ['ls-remote', '--symref', 'origin', 'HEAD'], { timeout: 60_000, env: NO_PROMPT });
  if (out === null) return { error: "couldn't reach origin" };
  const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(out)?.[1];
  return branch ? { branch } : { error: 'origin has no default branch' };
}

// The profile as origin has it, for a run that reads repos whose checkouts may be far behind (the nightly):
// origin's default branch, then the `base branch` its profile names, where profile changes land first. With
// `fetch`, each branch is fetched into its remote-tracking ref first; the checkout's own branches and working
// tree are never touched. `from` says where it came from: `origin` (with `branch` and `commit`), or `working
// tree` with `fallback` saying why, when origin can't be read or holds no profile the working tree does.
export function readOriginProfile(repoDir = process.cwd(), { fetch = true } = {}) {
  const root = repoRoot(repoDir);
  const remoteUrl = git(root, ['config', '--get', 'remote.origin.url']);
  const local = (fallback) => ({ ...readProfile(root), from: 'working tree', fallback });
  if (!remoteUrl) return local('no `origin` remote');
  const at = (branch) => {
    if (fetch && !fetchBranch(root, branch)) return { branch, error: `couldn't fetch \`${branch}\` from origin` };
    const commit = git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`]);
    if (!commit) return { branch, error: `origin has no branch \`${branch}\`` };
    try {
      return { branch, commit, read: profileAtRev(root, commit, remoteUrl) };
    } catch (e) {
      if (e instanceof Unreadable) return { branch, error: e.message };
      throw e;
    }
  };
  const { branch, error } = remoteDefault(root, fetch);
  if (error) return local(error);
  let got = at(branch);
  if (got.error) return local(got.error);
  const named = got.read.found && got.read.ok ? got.read.profile.baseBranch : null;
  if (named && named !== branch) {
    const atBase = at(named);
    if (!atBase.error && atBase.read.found) got = atBase;
  }
  const { found, present, ...result } = got.read;
  const where = { from: 'origin', branch: got.branch, commit: got.commit };
  if (found) return { root, file: join(root, result.source), ...result, ...where };
  if (workingSource(root, remoteUrl).found) return local(`origin/${got.branch} has no profile`);
  const message = present.length
    ? `no \`## Factory profile\` section in ${present.join(' or ')} on origin/${got.branch}`
    : `no CLAUDE.md or AGENTS.md on origin/${got.branch}`;
  return { root, source: result.source, file: join(root, result.source), ok: false, errors: [{ message }], proposal: proposeProfile(remoteUrl), ...where };
}

// The commit origin's base branch is at, for a check over checkouts that may be far behind: `base` as the profile on
// origin names it, else origin's default, null when neither is known; `commit`, null when the checkout has none;
// `fetched`, false when origin couldn't be read now and `commit` is what the last fetch left. When origin can't be
// read, the profile it had at the last fetch outranks the checkout's own, which may be older.
export function fetchOriginBase(root) {
  const now = readOriginProfile(root);
  const read = now.from === 'origin' ? now : readOriginProfile(root, { fetch: false });
  const base = (read.ok && read.profile.baseBranch) || read.branch || originDefault(root);
  const fetched = Boolean(base) && fetchBranch(root, base);
  const commit = (base && git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}^{commit}`])) || null;
  return { base, commit, fetched };
}

// The merge-gating keys come from the profile on origin/<base>, so a change can't loosen the gate it is
// judged by. With no readable base the gate is closed: every merge needs a yes for that change.
export function readGate(repoDir = process.cwd(), { base, head: headRev = 'HEAD' } = {}) {
  const root = repoRoot(repoDir);
  const remoteUrl = git(root, ['config', '--get', 'remote.origin.url']);
  const atRev = (rev) => profileAtRev(root, rev, remoteUrl);
  const headCommit = headRev.startsWith('-') ? null : git(root, ['rev-parse', '--verify', '--quiet', `${headRev}^{commit}`]);
  let head = null;
  try {
    const headRead = headCommit ? atRev(headCommit) : {};
    if (headRead.ok) head = gateOf(headRead.profile);
  } catch (e) {
    if (!(e instanceof Unreadable)) throw e;
  }
  const hostDefaults = {
    ciWait: { github: GITHUB_CI_WAIT_DEFAULT, bitbucket: BITBUCKET_CI_WAIT_DEFAULT }[parseRemote(remoteUrl)?.kind] ?? null,
    review: 'default',
  };
  const branch = base ? base.replace(/^origin\//, '') || null : originDefault(root);
  const result = { root, base: branch, commit: null, source: null, from: 'closed', head };

  const closed = (message, extra = {}) => ({
    ...result,
    ok: false,
    gate: { ...CLOSED_GATE, ...hostDefaults },
    changed: [],
    errors: [{ message: `${message}, so the gate is closed: every merge needs a yes for that change` }],
    ...extra,
  });
  if (!remoteUrl) return closed('no `origin` remote to read the base branch\'s profile from');
  if (!branch) return closed('no base branch given and origin has no default branch (pass --base <branch>)');
  if (!headCommit) {
    return closed(`no commit \`${headRev}\` for the change's head`);
  }
  if (branch === (git(root, ['rev-parse', '--abbrev-ref', headRev]) ?? '').replace(/^origin\//, '')) return closed(`the base \`${branch}\` is the change's own branch`);
  const ref = `refs/remotes/origin/${branch}`;
  if (!fetchBranch(root, branch)) return closed(`couldn't fetch \`${branch}\` from origin`);
  result.commit = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (!result.commit) return closed(`origin has no branch \`${branch}\``);

  let baseRead;
  try {
    baseRead = atRev(result.commit);
  } catch (e) {
    if (e instanceof Unreadable) return closed(e.message);
    throw e;
  }
  if (baseRead.found && !baseRead.ok) {
    return closed(`the profile in ${baseRead.source} on origin/${branch} has errors`, { source: baseRead.source, baseErrors: baseRead.errors });
  }
  const atBase = baseRead.found ? gateOf(baseRead.profile) : { ...DEFAULT_GATE, ...hostDefaults };
  const gate = { ...atBase };
  for (const key of Object.keys(STRICTNESS)) if (head) gate[key] = stricter(key, atBase[key], head[key]);
  const changed = head
    ? Object.entries(GATE_KEYS)
        .filter(([k]) => head[k] !== atBase[k])
        .map(([k, line]) => ({ key: line, base: atBase[k], head: head[k], applied: gate[k] }))
    : [];
  return { ...result, ok: true, from: baseRead.found ? 'base' : 'defaults', source: baseRead.found ? baseRead.source : null, gate, changed };
}

const USAGE = 'usage: swf-profile.mjs [--repo <dir>] [--gate [--base <branch>] [--head <ref>] | [--origin] [--base-branch]]\n';

function main(argv) {
  let repo;
  let gate = false;
  let branchOnly = false;
  let fromOrigin = false;
  let base;
  let head;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo' && argv[i + 1]) repo = argv[++i];
    else if (argv[i] === '--gate') gate = true;
    else if (argv[i] === '--origin') fromOrigin = true;
    else if (argv[i] === '--base-branch') branchOnly = true;
    else if (argv[i] === '--base' && argv[i + 1]) base = argv[++i];
    else if (argv[i] === '--head' && argv[i + 1]) head = argv[++i];
    else if (argv[i] === '--help' || argv[i] === '-h') {
      process.stdout.write(USAGE);
      return EXIT.ok;
    } else {
      process.stderr.write(`swf-profile: unknown argument \`${argv[i]}\`\n${USAGE}`);
      return EXIT.usage;
    }
  }
  if (branchOnly && (gate || base !== undefined || head !== undefined)) {
    process.stderr.write(`swf-profile: --base-branch goes alone\n${USAGE}`);
    return EXIT.usage;
  }
  if (fromOrigin && gate) {
    process.stderr.write(`swf-profile: --gate always reads origin; --origin goes without it\n${USAGE}`);
    return EXIT.usage;
  }
  if ((base !== undefined || head !== undefined) && !gate) {
    process.stderr.write(`swf-profile: --base and --head go with --gate\n${USAGE}`);
    return EXIT.usage;
  }
  if (repo && !existsSync(repo)) {
    process.stderr.write(`swf-profile: no such directory: ${repo}\n`);
    return EXIT.usage;
  }
  if (branchOnly) {
    const branch = baseBranch(repo, { origin: fromOrigin, fetch: fromOrigin });
    if (!branch) process.stderr.write('swf-profile: no `base branch` in the profile and origin has no default branch\n');
    else process.stdout.write(`${branch}\n`);
    return branch ? EXIT.ok : EXIT.notFound;
  }
  const result = gate ? readGate(repo, { base, head }) : fromOrigin ? readOriginProfile(repo) : readProfile(repo);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.ok ? EXIT.ok : EXIT.notFound;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
