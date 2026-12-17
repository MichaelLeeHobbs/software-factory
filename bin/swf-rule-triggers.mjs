import { homedir } from 'node:os';
import { basename, isAbsolute, resolve } from 'node:path';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const UI_EXT = /\.(html?|css|scss|sass|less|jsx|tsx|vue|svelte|astro)$/i;
const CODE_EXT = '(?:[cm]?[jt]sx?|py|rb|go|rs|php|java|kt|cs|scala|swift|dart|exs?|vue|svelte)';
const TEST_PATHS = [
  new RegExp(`[.](test|spec)[.]${CODE_EXT}$`),
  new RegExp(`_(test|spec)[.]${CODE_EXT}$`),
  /(^|\/)test_[^/]+\.py$/,
  /[a-z0-9](Test|Tests|IT)\.(java|kt|cs|scala|php|swift)$/,
  new RegExp(`(^|/)__tests__/.+[.]${CODE_EXT}$`),
];
const FINISH_NAME = '(?:Done|Review|In Review|Closed|Resolved)';
const FINISH_STATUS = new RegExp(`Transitioned\\s+\\S+\\s+(?:→|->)\\s+${FINISH_NAME}\\b|"(?:toName|status|name)"\\s*:\\s*"${FINISH_NAME}"`, 'i');
export const slash = (p) => p.replace(/\\/g, '/');
export const isTestPath = (p) => Boolean(p) && TEST_PATHS.some((re) => re.test(slash(p)));
export const isUiPath = (p) => Boolean(p) && UI_EXT.test(p) && !isTestPath(p);

// Words of each simple command. Quotes are honoured, so an operator inside a quoted string doesn't split it,
// and redirects (`2>&1`, `> out.txt`) are dropped so they never read as arguments.
function commandSegments(command) {
  const segments = [[]];
  const tokens = command.match(/"(?:[^"\\]|\\.)*"?|'[^']*'?|&&|\|\||[;|\n]|(?:[^\s"';|&]|&(?!&))+/g) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (['&&', '||', ';', '|', '\n'].includes(tok)) segments.push([]);
    else if (/^[\d*&]?[<>]+$/.test(tok)) {
      if (!['&&', '||', ';', '|', '\n'].includes(tokens[i + 1])) i++;
    }
    else if (!/^[^"']*[<>]/.test(tok)) segments.at(-1).push(tok);
  }
  return segments;
}

const unquote = (w) => w.replace(/^(["'])([\s\S]*)\1?$/, '$2').replace(/^["']|["']$/g, '');

const DEP_ADD = new Set(['add', 'remove', 'rm', 'uninstall', 'un', 'update', 'up', 'upgrade']);
const DEP_INSTALL = new Set(['install', 'i']);
const VALUE_FLAGS = {
  js: new Set(['--dir', '-C', '--filter', '-F', '--prefix', '--cwd', '--workspace', '--config']),
  pip: new Set(['-r', '--requirement', '-c', '--constraint']),
};

// Positional words, skipping flags and the value a flag takes (`pnpm --dir app add zod`, `npm i --prefix web`).
function positional(args, valueFlags) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (valueFlags.has(args[i])) i++;
    else if (!args[i].startsWith('-')) out.push(args[i]);
  }
  return out;
}

function changesDependencies([tool, ...args]) {
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(tool)) {
    if (args.includes('-g') || args.includes('--global')) return false;
    const [verb, ...packages] = positional(args, VALUE_FLAGS.js);
    return DEP_ADD.has(verb) || (DEP_INSTALL.has(verb) && packages.length > 0);
  }
  if (tool === 'pip' || tool === 'pip3') {
    const [verb, ...packages] = positional(args, VALUE_FLAGS.pip);
    return verb === 'install' && packages.length > 0;
  }
  if (['python', 'python3', 'py'].includes(tool) && args[0] === '-m' && args[1] === 'pip') return changesDependencies(['pip', ...args.slice(2)]);
  if (tool === 'uv' && args[0] === 'pip') return changesDependencies(['pip', ...args.slice(1)]);
  const [verb] = positional(args, new Set());
  if (['uv', 'cargo', 'poetry'].includes(tool)) return verb === 'add' || verb === 'remove';
  return tool === 'go' && verb === 'get';
}

const WRAPPERS = new Set(['sudo', '&', 'npx', 'corepack', 'command', 'exec']);
const CLI_SCRIPTS = { 'pnpm.cjs': 'pnpm', 'pnpm.mjs': 'pnpm', 'npm-cli.js': 'npm', 'yarn.js': 'yarn', 'yarn.cjs': 'yarn', 'twg-json.mjs': 'twg' };
const toolName = (word) => basename(slash(word)).replace(/\.(exe|cmd|ps1)$/i, '');

// `A="x y"` is two tokens, `A=` and the value, which must not read as a word of the command.
const isQuotedValue = (tokens, i) => i > 0 && /^[A-Za-z_]\w*=$/.test(tokens[i - 1]) && /^["']/.test(tokens[i]);

// Each simple command as unquoted words, the program's bare name first, past env settings and wrappers
// (`timeout 60 pnpm add`, `node .../pnpm.cjs add`, `& pnpm add`) and into `bash -c "..."`.
export function simpleCommands(command) {
  const out = [];
  for (const segment of commandSegments(command)) {
    let words = segment.flatMap((w, i) => (isQuotedValue(segment, i) ? [] : [unquote(w)]));
    for (;;) {
      if (/^[A-Za-z_]\w*=/.test(words[0] ?? '') || WRAPPERS.has(words[0])) words = words.slice(1);
      else if (words[0] === 'timeout') {
        words = words.slice(1);
        while (words[0]?.startsWith('-')) words = words.slice(1);
        if (/^\d/.test(words[0] ?? '')) words = words.slice(1);
      } else if (toolName(words[0] ?? '') === 'node' && CLI_SCRIPTS[toolName(words[1] ?? '')]) words = [CLI_SCRIPTS[toolName(words[1])], ...words.slice(2)];
      else break;
    }
    if (!words.length) continue;
    words = [toolName(words[0]), ...words.slice(1)];
    if (['bash', 'sh', 'zsh'].includes(words[0]) && words[1] === '-c' && words[2]) out.push(...simpleCommands(words[2]));
    else out.push(words);
  }
  return out;
}

// A heredoc's or PowerShell here-string's body is data (a commit message), not commands.
export const withoutHeredocs = (command) =>
  command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2[ \t]*(?=\n|$)/g, '')
    .replace(/@(['"])[ \t]*\r?\n[\s\S]*?\r?\n\1@/g, "''");

const CD = new Set(['cd', 'pushd', 'Push-Location', 'Set-Location', 'sl', 'chdir']);
// Git Bash hands native tools `/c/x` as `C:/x`; a hook resolving the same text must do the same.
const nativePath = (p) => (process.platform === 'win32' ? p.replace(/^\/([a-z])(?=\/|$)/i, '$1:') : p);
export const within = (dir, p) => (isAbsolute(nativePath(p)) ? nativePath(p) : resolve(dir, nativePath(p)));
const cdTarget = ([, ...args]) => {
  const named = args.findIndex((a) => /^-(Path|LiteralPath)$/i.test(a));
  return named >= 0 ? args[named + 1] : args.find((a) => !a.startsWith('-'));
};

// Each simple command with the directory it runs in, following `cd`/`Set-Location` from `cwd`.
export function commandsWithDir(command, cwd) {
  let dir = cwd;
  return simpleCommands(withoutHeredocs(command)).map((words) => {
    if (CD.has(words[0]) && cdTarget(words)) dir = within(dir, cdTarget(words));
    return { words, dir };
  });
}

// A git call's directory and its subcommand's words, past global options, or null when it isn't git or an
// option (`--git-dir`, `--work-tree`) makes the target unclear.
export function gitCall(words, dir) {
  if (words[0] !== 'git') return null;
  let at = dir;
  let i = 1;
  for (; i < words.length && words[i].startsWith('-'); i++) {
    if (words[i] === '-C') at = within(at, words[++i] ?? '.');
    else if (words[i] === '-c') i++;
    else if (/^--(git-dir|work-tree)\b/.test(words[i])) return null;
  }
  return words[i] ? { dir: at, verb: words[i], args: words.slice(i + 1) } : null;
}

// The words of the first simple command that adds, removes or bumps a dependency, or null.
const dependencySegment = (command) => simpleCommands(command).find(changesDependencies) ?? null;

export const isDependencyCommand = (command) => dependencySegment(command) !== null;

export function isRepoConfigPath(filePath, home = homedir()) {
  const p = slash(filePath);
  const name = basename(p);
  if (p.toLowerCase().startsWith(`${slash(home).toLowerCase()}/.claude/`)) return false;
  if (name === '.gitignore' || name === '.mcp.json') return true;
  return /\/\.claude\/settings(\.local)?\.json$/.test(p);
}

export const shellCommand = (c) => (SHELL_TOOLS.has(c.name) && typeof c.input?.command === 'string' ? c.input.command : '');
const editedPath = (c) => {
  const p = EDIT_TOOLS.has(c.name) ? c.input?.file_path ?? c.input?.notebook_path : '';
  return typeof p === 'string' ? p : '';
};
const fileLabel = (c) => `${c.name} ${basename(slash(editedPath(c)))}`;
const MANIFESTS = new Set(['package.json', 'pnpm-workspace.yaml', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod']);
const GITIGNORE_APPEND = />>?\s*["']?[^\s"';|&]*\.gitignore\b/;

// A card closed, merged, filed or moved (Jira transitions only count once twg reports a finish status).
function cardCall([tool, area, verb, sub, ...rest]) {
  if (tool === 'gh' && ((area === 'issue' && (verb === 'close' || verb === 'create')) || (area === 'pr' && verb === 'merge'))) return { label: `gh ${area} ${verb}` };
  if (tool !== 'twg' || area !== 'jira' || verb !== 'workitem') return null;
  if (sub === 'create') return { label: 'twg jira workitem create' };
  if (sub === 'transition' && rest.some((w) => w.startsWith('--transition-id'))) return { label: 'twg jira workitem transition', transition: true };
  return null;
}
const firstCardCall = (c) => simpleCommands(shellCommand(c)).map(cardCall).find(Boolean) ?? null;

// The first line of the block rules/on-demand/review.md tells a reviewer's brief to carry.
export const REVIEW_CHECKS = 'Repeated findings, check each:';
const FIXES_A_REVIEW = /^\W*(?:re-?)?(?:fix|build|apply|address|implement|plan|write)\b/i;

// "diff" anywhere, or "review one commit"; a bare "commit" would match every brief that says "do not commit".
const REVIEWS_A_CHANGE = /\bdiff\b|\breview(?:ing)? (?:\w+ )?commits?\b/i;

// A subagent started to review a change whose brief lacks the checks (issue #257).
function bareReviewBrief({ name, input }) {
  if (name !== 'Agent' && name !== 'Task') return false;
  const description = String(input?.description ?? '');
  const prompt = String(input?.prompt ?? '');
  return /\breview\b/i.test(description) && !FIXES_A_REVIEW.test(description) && REVIEWS_A_CHANGE.test(`${description}\n${prompt}`) && !prompt.includes(REVIEW_CHECKS);
}

// A result this long is a big output, to the `search` rule and to the usage scan's cost by call pattern.
export const BIG_OUTPUT_CHARS = 10_000;
const READS_OR_LISTS = /^(Read|Grep|Glob)$|(^|__)list_\w+$/;

// A script that starts several processes or workers whose loop only burns CPU (issue #292). Runs on every shell call
// and file write, so each pattern is bounded and the cheap tests come first.
const CLOCK = '(?:Date\\.now\\(\\)|performance\\.now\\(\\)|process\\.hrtime(?:\\.bigint\\(\\)|\\(\\))?|time\\.(?:time|monotonic|perf_counter)\\(\\)|Get-Date|\\$SECONDS)';
const START = '\\b(?:spawn|fork|exec|execFile|Popen|Process|Pool|ProcessPoolExecutor)\\s*\\(|\\bnew\\s+Worker\\s*\\(|\\bStart-(?:Job|ThreadJob|Process)\\b';
// A counted repeat (for with a bound, Array.from with a length, Array(n), 1..n, range) encloses a start: its gap holds
// no await, and no `;` or `}` that would end the repeated statement or block first.
const COUNTED = '\\bfor\\s*\\([^;)\\n]{0,60};[^;)\\n]{0,60}<[^;)\\n]{0,40};[^)\\n]{0,40}\\)|\\bArray\\.from\\(\\s*\\{\\s*length\\s*:[^}\\n]{0,60}\\}|\\bArray\\([^)\\n]{1,40}\\)|\\b\\d+\\.\\.\\d+\\s*\\||\\bfor\\s+\\w+\\s+in\\s+range\\([^)\\n]{0,40}\\)';
const STARTS = new RegExp(START);
const CORES = /\bcpus\(\)|\b(?:availableParallelism|hardwareConcurrency|cpu_count|nproc|NUMBER_OF_PROCESSORS|ProcessorCount)\b/;
const REPEATED = new RegExp(`(?:${COUNTED})(?:(?!\\bawait\\b)[^;{}]){0,100}?(?:\\{(?:(?!\\bawait\\b)[^}]){0,200}?)?(?:${START})|(?:${START})[^\\n]{0,100}\\bfor\\s+\\w+\\s+in\\s+range\\(`);
// A shell for loop whose own body backgrounds with a single &; a done not followed by & ends the search.
const SHELL_FANOUT = /\bfor\s+\w+\s+in\s[^;\n]{0,100}[;\n]\s*do\b(?:(?!\bdone\b(?!\s*&))[\s\S]){0,300}?(?<![&>])&(?![&>])|\bfor\s*\(\([^)\n]{0,60}\)\)\s*[;\n]\s*do\b(?:(?!\bdone\b(?!\s*&))[\s\S]){0,300}?(?<![&>])&(?![&>])/;
const CLOCK_READ = new RegExp(CLOCK);
// Endless or clock-timed loops with the text of their body: a braced block (one nested level), a bare `;` or one
// unbraced statement (JS, PowerShell), indented lines (Python), do..done (shell).
const LOOPS = [
  [new RegExp(`\\b(?:while\\s*\\(\\s*(?:true|1|!0|\\$true)\\s*\\)|for\\s*\\(\\s*;\\s*;\\s*\\)|while\\s*\\([^)\\n]{0,80}${CLOCK}[^)\\n]{0,80}\\)|for\\s*\\([^;\\n]{0,80};[^;\\n]{0,80}${CLOCK}[^;\\n]{0,80};[^;\\n]{0,40}\\))\\s{0,20}(?:\\{((?:[^{}]|\\{[^{}]{0,200}\\}){0,600})\\}|;|([^;"'\`\\n{}]{1,200})(?:[;\\n"'\`]|$))`, 'g'), false],
  [new RegExp(`\\bwhile\\s{1,5}(?:True|[^\\n:]{0,80}${CLOCK}[^\\n:]{0,80})\\s{0,5}:([^\\n]{0,200}(?:\\n[ \\t]+[^\\n]{0,200}){0,6})`, 'g'), false],
  [new RegExp(`\\bwhile\\s+(?:true|:|\\[[^\\]\\n]{0,80}${CLOCK}[^\\]\\n]{0,80}\\])\\s*;?\\s*do\\b((?:(?!\\bdone\\b)[\\s\\S]){0,300})\\bdone\\b`, 'g'), true],
];
// Maths, a clock read or hashing; any other call (a sleep, a read, a queue take) is work or waiting.
const SAFE_CALL = /^(?:for|while|if|switch|range|Array)$|^\[?[Mm]ath\]?(?:\.|::)|^hashlib\.|(?:^|[.:])(?:now|hrtime|bigint|time|monotonic|perf_counter|createHash|update|digest|pbkdf2Sync|scryptSync|fill)$/;
const SHELL_MATHS = /^\s*(?::|true|\(\(.*\)\)|let\s.*|\w+=(?:\$\(\(.*\)\)|\S*))?\s*$/;

function burnsCpu(whole, body, shell) {
  if (/\b(?:await|yield)\b/.test(body) || (/\b(?:break|return)\b/.test(body) && !CLOCK_READ.test(whole))) return false;
  if (shell) return body.split(/[;\n]/).every((s) => SHELL_MATHS.test(s));
  if (/\b[A-Z][a-z]+-[A-Z]\w+/.test(body.replaceAll('Get-Date', ''))) return false;
  return [...body.matchAll(/([\w$.[\]:]+)\s*\(/g)].every(([, name]) => SAFE_CALL.test(name));
}

function startsBurners(text) {
  const fanout = SHELL_FANOUT.test(text);
  if (!fanout && !STARTS.test(text)) return false;
  if (!fanout && !CORES.test(text) && !REPEATED.test(text)) return false;
  const doWhileTail = (m) => m[0].startsWith('while') && m[1] === undefined && m[2] === undefined && /\}\s*$/.test(text.slice(Math.max(0, m.index - 20), m.index));
  return LOOPS.some(([re, shell]) => [...text.matchAll(re)].some((m) => !doWhileTail(m) && burnsCpu(m[0], m[1] ?? m[2] ?? '', shell)));
}

// Each rule, keyed by its on-demand file's name, matches the tool calls the rule is for. `call` takes
// { name, input } and returns a short label for a match, else null. Where `confirm` returns a check, the
// match counts only once the call's result passes it: the hook delivers such a rule after the call, the
// scan counts it as triggered only then. A `refuse` rule shapes or stops the call's own input (a session's or a reviewer's brief, a
// script that would burn CPU), which is written before any context arrives, so the hook delivers it by refusing that call once.
export const RULES = {
  deps: {
    call: (c) => {
      if (MANIFESTS.has(basename(slash(editedPath(c))))) return fileLabel(c);
      return dependencySegment(shellCommand(c))?.slice(0, 3).join(' ') ?? null;
    },
  },
  ui: { call: (c) => (isUiPath(editedPath(c)) ? fileLabel(c) : null) },
  tests: { call: (c) => (isTestPath(editedPath(c)) ? fileLabel(c) : null) },
  'repo-config': {
    call: (c, home) => {
      if (isRepoConfigPath(editedPath(c), home)) return fileLabel(c);
      if (simpleCommands(shellCommand(c)).some(([tool, a, b]) => tool === 'claude' && a === 'plugin' && b === 'install')) return 'claude plugin install';
      return GITIGNORE_APPEND.test(shellCommand(c)) ? '>> .gitignore' : null;
    },
  },
  sessions: { call: (c) => (/(^|__)start_session$/.test(String(c.name ?? '')) ? 'start_session' : null), refuse: true },
  review: { call: (c) => (bareReviewBrief(c) ? `${c.name} review` : null), refuse: true },
  'machine-load': {
    call: (c) => {
      const text = c.name === 'Write' ? c.input?.content : shellCommand(c);
      if (typeof text !== 'string' || !startsBurners(text)) return null;
      return (c.name === 'Write' ? fileLabel(c) : `${c.name} load script`).replaceAll('`', '');
    },
    refuse: true,
  },
  search: {
    call: (c) => (SHELL_TOOLS.has(c.name) || READS_OR_LISTS.test(String(c.name ?? '')) ? c.name : null),
    confirm: () => (text) => text.length >= BIG_OUTPUT_CHARS,
  },
  leftovers: {
    call: (c) => firstCardCall(c)?.label ?? null,
    confirm: (c) => Boolean(firstCardCall(c)?.transition) && ((text) => FINISH_STATUS.test(text)),
  },
};

// Every rule a call matches, as [rule, label] pairs.
export const matchRules = (c, home = homedir()) =>
  Object.entries(RULES).flatMap(([rule, { call }]) => {
    const label = call(c, home);
    return label ? [[rule, label]] : [];
  });

// The rules to deliver for a call: before it, each match without a `confirm` check; after it (with the
// call's result text), each match whose check passes.
export const rulesToDeliver = (c, { after = false, result = '', home = homedir() } = {}) =>
  matchRules(c, home).filter(([rule]) => {
    const check = RULES[rule].confirm?.(c);
    return after ? Boolean(check) && check(result) : !check;
  });

// The hook opens each delivery with this line; the scan finds it in the transcript and counts the rule read.
export const deliveryHeader = (rule, label) => `swf on-demand rule \`${rule}\` (for \`${label}\`). It applies to this work; no need to read the file:`;
export const DELIVERED = /^swf on-demand rule `([a-z-]+)`/gm;
// The rules a transcript attachment shows the hook delivered.
export const deliveredRules = (attachment) =>
  attachment?.type === 'hook_additional_context'
    ? [].concat(attachment.content ?? []).flatMap((text) => [...String(text).matchAll(DELIVERED)].map((m) => m[1]))
    : [];
// A refusal's reason reaches the transcript inside the harness's own error text, not at a line start.
export const REFUSED = /swf on-demand rule `([a-z-]+)` \(for `[^`]*`\)\. This call was refused once/g;
export const refusalHeader = (rule, label) =>
  `swf on-demand rule \`${rule}\` (for \`${label}\`). This call was refused once so its input can follow the rule: send it again, rewritten to follow it. The rule:`;
