#!/usr/bin/env node
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exitTable, isMain } from '../bin/swf-cli.mjs';
import { readConfig } from '../bin/swf-config.mjs';
import { stalePages } from '../bin/swf-pages.mjs';
import { byHandSince, readChangelog } from '../hooks/lib/update-check.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_FILE = '.install-state.json';
// Version 1 keyed files relative to swf/; version 2 keys them relative to the claude dir.
const STATE_VERSION = 2;
const TASKS = 'scheduled-tasks';
export const EXIT = exitTable({ ok: 0, failed: 1, usage: 2, needsAttention: 3 });
export const EXIT_NEEDS_ATTENTION = EXIT.needsAttention;

const hashText = (data) => createHash('sha256').update(data).digest('hex');

function sha256(path) {
  return hashText(readFileSync(path));
}

const posix = (p) => p.split('\\').join('/');

function readSchedules(sourceDir) {
  const path = join(sourceDir, TASKS, 'schedules.json');
  if (!existsSync(path)) return new Map();
  const list = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(list)) throw new Error(`${path} must hold an array of schedules`);
  return new Map(list.map((s) => [s.taskId, s]));
}

export function plannedFiles({ sourceDir, claudeDir, platform }) {
  const swfDir = join(claudeDir, 'swf');
  const files = [];
  const swf = (src, rel, extra = {}) =>
    files.push({ src, dest: join(swfDir, rel), key: `swf/${rel}`, root: 'swf', file: rel, kind: 'file', ...extra });

  swf(join(sourceDir, 'rules', 'rules.md'), 'rules.md');
  if (platform === 'win32') swf(join(sourceDir, 'rules', 'windows.md'), 'windows.md');
  const onDemandDir = join(sourceDir, 'rules', 'on-demand');
  if (existsSync(onDemandDir)) {
    for (const name of readdirSync(onDemandDir).sort()) {
      if (name.endsWith('.md')) swf(join(onDemandDir, name), `on-demand/${name}`);
    }
  }
  const binDir = join(sourceDir, 'bin');
  if (existsSync(binDir)) {
    for (const name of readdirSync(binDir).sort()) {
      const src = join(binDir, name);
      if (statSync(src).isFile()) swf(src, `bin/${name}`);
    }
  }
  const pagesDir = join(sourceDir, 'pages');
  if (existsSync(pagesDir)) {
    for (const name of readdirSync(pagesDir).sort()) {
      const src = join(pagesDir, name, 'index.html');
      if (existsSync(src)) swf(src, `pages/${name}/index.html`);
    }
  }
  swf(join(sourceDir, 'skills', 'manager', 'assets', 'global-CLAUDE.md'), 'global/CLAUDE.md', { optional: true });

  const tasksDir = join(sourceDir, TASKS);
  if (existsSync(tasksDir)) {
    const schedules = readSchedules(sourceDir);
    for (const taskId of readdirSync(tasksDir).sort()) {
      const src = join(tasksDir, taskId, 'SKILL.md');
      if (!existsSync(src)) continue;
      const schedule = schedules.get(taskId);
      if (!schedule) throw new Error(`${TASKS}/${taskId} has no entry in ${TASKS}/schedules.json`);
      if (Array.isArray(schedule.platforms) && !schedule.platforms.includes(platform)) continue;
      const rel = `${TASKS}/${taskId}/SKILL.md`;
      files.push({ src, dest: join(claudeDir, rel), key: rel, root: 'claude', file: rel, kind: 'task', taskId, schedule });
    }
  }
  return files;
}

class StateVersionError extends Error {}

function readState(swfDir, notices) {
  const path = join(swfDir, STATE_FILE);
  if (!existsSync(path)) return { files: {} };
  try {
    const state = JSON.parse(readFileSync(path, 'utf8'));
    if (state && typeof state.files === 'object' && state.files !== null && !Array.isArray(state.files)) {
      if (state.version === STATE_VERSION) return { files: state.files, plugin: state.plugin ?? null };
      if (state.version === undefined || state.version === 1) {
        return { files: Object.fromEntries(Object.entries(state.files).map(([k, v]) => [`swf/${k}`, v])) };
      }
      throw new StateVersionError(
        `${path} is state version ${JSON.stringify(state.version)}, which this install doesn't know (it reads up to ${STATE_VERSION}). Install from the factory version that wrote it, or move the file aside to treat every installed file as edited.`,
      );
    }
  } catch (e) {
    if (e instanceof StateVersionError) throw e;
  }
  renameSync(path, `${path}.bad`);
  notices.push(`${STATE_FILE} was unreadable; set aside as ${STATE_FILE}.bad. Every existing file is treated as edited this run.`);
  return { files: {} };
}

// `plugin` is the swf version these files came from; the SessionStart hook compares it with the running plugin.
function writeState(swfDir, state, plugin) {
  const path = join(swfDir, STATE_FILE);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ version: STATE_VERSION, ...(plugin && { plugin }), files: state.files }, null, 2)}\n`);
  renameSync(tmp, path);
}

export function sourceVersion(sourceDir) {
  try {
    return JSON.parse(readFileSync(join(sourceDir, '.claude-plugin', 'plugin.json'), 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

function backupName(dest, now) {
  return `${dest}.bak-${now.toISOString().replace(/[:.]/g, '-')}`;
}

// The desktop app rewrites a task's SKILL.md when the task is created or edited there, with its own
// frontmatter and line endings. The frontmatter is the app's (title, description and schedule as the
// user set them), so only the prompt body is compared, recorded and replaced.
function splitTask(text) {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(text);
  return m ? { head: m[0], body: text.slice(m[0].length) } : { head: '', body: text };
}

const bodyHash = (text) => hashText(splitTask(text).body.replace(/\r\n/g, '\n').trim());

function withBody(destText, srcText) {
  const { head } = splitTask(destText);
  if (!head) return srcText;
  const { body } = splitTask(srcText);
  return head + (head.includes('\r\n') ? body.replace(/\r?\n/g, '\r\n') : body);
}

function installTask({ src, dest, key }, state, { force, now, label, result }) {
  const stale = `${dest}.new`;
  const srcText = readFileSync(src, 'utf8');
  const srcHash = bodyHash(srcText);
  if (!existsSync(dest)) {
    copyFileSync(src, dest);
    state.files[key] = srcHash;
    rmSync(stale, { force: true });
    return result('installed');
  }
  if (!lstatSync(dest).isFile()) return result('blocked');
  const destText = readFileSync(dest, 'utf8');
  const destHash = bodyHash(destText);
  if (destHash === srcHash) {
    state.files[key] = srcHash;
    rmSync(stale, { force: true });
    return result('unchanged');
  }
  // Installs before body hashing recorded the whole file's hash.
  if (destHash === state.files[key] || hashText(destText) === state.files[key]) {
    writeFileSync(dest, withBody(destText, srcText));
    state.files[key] = srcHash;
    rmSync(stale, { force: true });
    return result('updated');
  }
  if (force) {
    const backup = backupName(dest, now);
    copyFileSync(dest, backup);
    writeFileSync(dest, withBody(destText, srcText));
    state.files[key] = srcHash;
    rmSync(stale, { force: true });
    return result('replaced', { backup: label(backup) });
  }
  copyFileSync(src, stale);
  return result('kept-edited', { newVersion: label(stale) });
}

function fromKey(key) {
  return key.startsWith('swf/') ? { root: 'swf', file: key.slice(4) } : { root: 'claude', file: key };
}

/**
 * A destination whose hash matches neither the new source nor the hash recorded at the last
 * install is treated as user-edited (or pre-existing) and is never overwritten without `force`.
 * A scheduled task's prompt is only written once the app has registered the task (its folder
 * exists): the file alone schedules nothing. For a task only the prompt body is tracked; its
 * frontmatter stays as the app wrote it.
 */
export function missingImports({ claudeDir, platform }) {
  const wanted = ['@~/.claude/swf/rules.md'];
  if (platform === 'win32') wanted.push('@~/.claude/swf/windows.md');
  const path = join(claudeDir, 'CLAUDE.md');
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/).map((l) => l.trim()) : [];
  return wanted.filter((line) => !lines.includes(line));
}

export function install({
  sourceDir = REPO_ROOT,
  claudeDir = join(homedir(), '.claude'),
  platform = process.platform,
  force = false,
  now = new Date(),
} = {}) {
  const swfDir = join(claudeDir, 'swf');
  const planned = plannedFiles({ sourceDir, claudeDir, platform }).filter((f) => !f.optional || existsSync(f.src));
  const missing = planned.filter(({ src }) => !existsSync(src));
  if (missing.length) {
    throw new Error(`Factory source files missing: ${missing.map(({ src }) => src).join(', ')}`);
  }

  mkdirSync(swfDir, { recursive: true });
  const notices = [];
  const state = readState(swfDir, notices);
  const upgrade = Object.keys(state.files).length > 0;
  const results = [];
  const plannedKeys = new Set();

  for (const entry of planned) {
    const { src, dest, key, root, file } = entry;
    const rootDir = root === 'swf' ? swfDir : claudeDir;
    const label = (p) => posix(relative(rootDir, p));
    const result = (action, extra = {}) => results.push({ file, root, action, ...extra });
    plannedKeys.add(key);

    if (entry.kind === 'task') {
      if (existsSync(dirname(dest))) installTask(entry, state, { force, now, label, result });
      else {
        delete state.files[key];
        result('unregistered', { taskId: entry.taskId, schedule: entry.schedule, prompt: src });
      }
      continue;
    }

    const srcHash = sha256(src);
    const stale = `${dest}.new`;
    mkdirSync(dirname(dest), { recursive: true });

    if (!existsSync(dest)) {
      copyFileSync(src, dest);
      state.files[key] = srcHash;
      rmSync(stale, { force: true });
      result('installed');
      continue;
    }

    if (!lstatSync(dest).isFile()) {
      result('blocked');
      continue;
    }

    const destHash = sha256(dest);
    if (destHash === srcHash) {
      state.files[key] = destHash;
      rmSync(stale, { force: true });
      result('unchanged');
    } else if (destHash === state.files[key]) {
      copyFileSync(src, dest);
      state.files[key] = srcHash;
      rmSync(stale, { force: true });
      result('updated');
    } else if (force) {
      const backup = backupName(dest, now);
      copyFileSync(dest, backup);
      copyFileSync(src, dest);
      state.files[key] = srcHash;
      rmSync(stale, { force: true });
      result('replaced', { backup: label(backup) });
    } else {
      copyFileSync(src, stale);
      result('kept-edited', { newVersion: label(stale) });
    }
  }

  for (const key of Object.keys(state.files)) {
    if (!plannedKeys.has(key)) {
      delete state.files[key];
      results.push({ ...fromKey(key), action: 'orphaned' });
    }
  }

  const plugin = sourceVersion(sourceDir);
  writeState(swfDir, state, plugin);
  const imports = missingImports({ claudeDir, platform });
  const needsAttention = imports.length > 0 || results.some(
    (r) => r.action === 'kept-edited' || r.action === 'blocked' || (r.action === 'unregistered' && r.schedule.enabled !== false),
  );
  const previousPlugin = state.plugin ?? null;
  const byHand = upgrade && plugin && previousPlugin !== plugin ? byHandSince(readChangelog(sourceDir), previousPlugin, plugin) : [];
  let republish = [];
  try {
    republish = stalePages({ dir: join(swfDir, 'pages'), config: readConfig(process.env.SWF_CONFIG || join(swfDir, 'config.json')) });
  } catch (err) {
    notices.push(`published pages not checked: ${err.message}`);
  }
  return { swfDir, claudeDir, results, notices, imports, needsAttention, plugin, previousPlugin, byHand, republish };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') opts.force = true;
    else if (arg === '--claude-dir') {
      if (argv[i + 1] === undefined) throw new Error('--claude-dir needs a directory');
      opts.claudeDir = resolve(argv[++i]);
    } else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

const USAGE = `Usage: node scripts/install.mjs [--force] [--claude-dir <dir>]

Copies the factory's shared files into <claude-dir>/swf (default ~/.claude/swf), and
keeps the prompts of the factory's scheduled tasks in <claude-dir>/scheduled-tasks
once each task is registered in the desktop app.
Safe to rerun. A file you edited is kept; the new version is written beside it as
<file>.new. --force replaces edited files, saving your copy as <file>.bak-<time> first.

Exit codes: 0 done, 1 failed, 2 bad arguments, 3 done but something needs your attention:
a file was kept (KEPT) or is blocked (BLOCKED), a scheduled task that is on by default
isn't registered in the desktop app yet (REGISTER), or <claude-dir>/CLAUDE.md doesn't
import the rules yet (IMPORT).`;

const MESSAGES = {
  installed: (r) => `installed  ${r.file}`,
  updated: (r) => `updated    ${r.file}`,
  unchanged: (r) => `unchanged  ${r.file}`,
  replaced: (r) => `replaced   ${r.file} (your edited copy saved as ${r.backup})`,
  'kept-edited': (r) =>
    `KEPT       ${r.file}: it was edited since the last install. New version written to ${r.newVersion}; compare them, or rerun with --force to replace (your copy is saved first).`,
  blocked: (r) => `BLOCKED    ${r.file}: something other than a file is in the way. Move it and rerun.`,
  orphaned: (r) =>
    r.root === 'swf'
      ? `orphaned   ${r.file}: no longer part of the factory. Left in place; delete it if you don't use it.`
      : `orphaned   ${r.file}: no longer part of the factory. Left in place; delete the task in the desktop app if you don't use it.`,
};

function registration(r) {
  const s = r.schedule;
  const when = s.cronExpression ? `cron "${s.cronExpression}" (local time)` : 'no schedule (run by hand)';
  const head = s.enabled === false
    ? `optional   ${r.taskId}: off by default. ${s.description} To use it, register it with ${when}.`
    : `REGISTER   ${r.taskId}: not scheduled yet. Register it with ${when}.`;
  return [
    head,
    s.enabled === false
      ? `           Claude in the desktop app: only if the human opts in, create it with the scheduled-tasks tool (taskId "${r.taskId}", title "${s.title}", description as in`
      : `           Claude in the desktop app: create it with the scheduled-tasks tool (taskId "${r.taskId}", title "${s.title}", description as in`,
    `           its frontmatter, ${when}, prompt the text after the frontmatter of ${r.prompt}).`,
    '           Then rerun this install so it keeps the prompt up to date.',
  ];
}

if (isMain(import.meta.url)) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(EXIT.usage);
  }
  if (opts.help) {
    console.log(USAGE);
  } else {
    try {
      const { swfDir, claudeDir, results, notices, imports, needsAttention, byHand, republish } = install(opts);
      console.log(`Software factory files in ${swfDir}`);
      for (const n of notices) console.log(`  NOTE       ${n}`);
      for (const r of results.filter((x) => x.root === 'swf')) console.log(`  ${MESSAGES[r.action](r)}`);
      for (const line of imports) {
        console.log(`  IMPORT     add the line ${line} to ${join(claudeDir, 'CLAUDE.md')}: sessions and subagents get the factory rules only through it.`);
      }
      const tasks = results.filter((x) => x.root === 'claude');
      if (tasks.length) {
        console.log(`Scheduled task prompts in ${join(claudeDir, TASKS)} (a prompt file alone schedules nothing; the desktop app holds the schedule)`);
        for (const r of tasks) {
          const lines = r.action === 'unregistered' ? registration(r) : [MESSAGES[r.action]({ ...r, file: r.file.slice(TASKS.length + 1) })];
          for (const line of lines) console.log(`  ${line}`);
        }
      }
      if (byHand.length) {
        console.log('Steps by hand from the releases this install brought in (CHANGELOG.md):');
        for (const s of byHand) console.log(`  BY HAND    ${s.version}: ${s.step}`);
      }
      if (republish.length) {
        console.log(`  REPUBLISH  ${republish.join(', ')}: your published copy is older than this install. Say "publish my swf pages" in any Claude session.`);
      }
      if (needsAttention) {
        console.log('Something needs your attention (see IMPORT, REGISTER, KEPT or BLOCKED above).');
        process.exitCode = EXIT_NEEDS_ATTENTION;
      }
    } catch (err) {
      console.error(`Install failed: ${err.message}`);
      process.exitCode = EXIT.failed;
    }
  }
}
