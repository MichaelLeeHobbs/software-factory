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

const unquote = (w) => w.replace(/^(["'])([\s\S]*)\1?$/, '$2').replace(/^["']|["']$/g, '');

const SHELL_KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', 'time', '!']);
const WRAPPERS = new Set(['sudo', '&', 'npx', 'corepack', 'command', 'exec', 'env']);
const CLI_SCRIPTS = { 'pnpm.cjs': 'pnpm', 'pnpm.mjs': 'pnpm', 'npm-cli.js': 'npm', 'yarn.js': 'yarn', 'yarn.cjs': 'yarn', 'twg-json.mjs': 'twg', 'swf-card.mjs': 'swf-card', 'swf-change.mjs': 'swf-change' };
export const toolName = (word) => basename(slash(word)).replace(/\.(exe|cmd|ps1)$/i, '');

// `A="x y"` is two tokens, `A=` and the value, which must not read as a word of the command.
const isQuotedValue = (tokens, i) => i > 0 && /^[A-Za-z_]\w*=$/.test(tokens[i - 1]) && /^["']/.test(tokens[i]);

// A segment's tokens as unquoted words, past the shell keywords, env settings and wrappers before its program.
function pastPrefix(tokens) {
  let words = tokens.flatMap((w, i) => (isQuotedValue(tokens, i) ? [] : [unquote(w)]));
  const keywords = [];
  for (;;) {
    if (SHELL_KEYWORDS.has(words[0])) {
      const [keyword] = words;
      keywords.push(keyword);
      words = words.slice(1);
      if (keyword === 'time') while (words[0]?.startsWith('-')) words = words.slice(1);
    } else if (/^[A-Za-z_]\w*=/.test(words[0] ?? '') || WRAPPERS.has(words[0])) words = words.slice(1);
    else if (words[0] === 'timeout') {
      words = words.slice(1);
      while (words[0]?.startsWith('-')) words = words.slice(1);
      if (/^\d/.test(words[0] ?? '')) words = words.slice(1);
    } else if (toolName(words[0] ?? '') === 'node' && CLI_SCRIPTS[toolName(words[1] ?? '')]) words = [CLI_SCRIPTS[toolName(words[1])], ...words.slice(2)];
    else return { keywords, words };
  }
}

const TOKEN = /"(?:[^"\\]|\\.)*"?|'[^']*'?|&&|\|\||;;&?|;&(?!&)|[;|\n(){}]|(?:\\[(){}]|[^\s"';|&(){}]|&(?!&))+/g;
const OPERATOR = /^(?:&&|\|\||;;?&?|\||\n)$/;
const FUNCTION_NAME = /^[\w.:-]+$/;
// PowerShell: what takes a block after its parentheses, what takes one directly, and a cmdlet that runs a script block.
const TAKES_PARENS = /^(?:if|elseif|for|foreach|while|until|switch|function)(?=\(|$)/i;
const TAKES_BLOCK = /^(?:try|catch|finally|function|filter|trap|begin|process|end|%|\?)$/i;
// Enough tokens to tell a command's program; reading them all at each parenthesis is quadratic.
const HEAD = 20;
const CMDLET = /^(?!Write-)[A-Za-z]+-[A-Za-z]+$/i;

// The tokens of each simple command, and the innermost subshell around it (`scope`, linked to its `parent`: a `cd`
// inside one ends with it). Quotes are honoured, so an operator inside a quoted string doesn't split it, and
// redirects (`2>&1`, `> out.txt`) are dropped so they never read as arguments. A parenthesis or brace splits only where
// the shell would run what it holds; in `$(...)`, `((i++))`, `stash@{0}` or `{a,b}` it stays part of the word.
function commandSegments(command, outer) {
  const segments = [{ tokens: [], scope: outer }];
  const open = [];
  let tokens = segments[0].tokens;
  let word = '';
  let end = 0;
  let isTarget = false; // the next token is a redirect's target
  let blockNext = false; // a brace here opens a block
  let definesFunction = false;

  const innermost = () => open.findLast((o) => o.scope)?.scope ?? outer;
  const split = () => {
    tokens = [];
    isTarget = false;
    segments.push({ tokens, scope: innermost() });
  };
  const add = (tok) => {
    if (isTarget) isTarget = false;
    else if (/^[\d*&]?[<>]+$/.test(tok)) isTarget = true;
    else if (!/^[^"']*[<>]/.test(tok)) tokens.push(tok);
  };
  const lastOpen = (type) => open.findLastIndex((o) => o.type === type);
  const flush = () => {
    if (!word) return;
    const tok = word;
    word = '';
    add(tok);
    if (tok === 'esac' && tokens.length === 1 && lastOpen('case') >= 0) {
      open.length = lastOpen('case');
      segments.pop();
      split();
    } else if (tok === 'in' && tokens.includes('case')) {
      const { words } = pastPrefix(tokens.slice(0, HEAD));
      if (words[0] !== 'case' || words.length < 3) return;
      open.push({ type: 'case', pattern: { depth: 0, begun: false, comment: false } });
      split();
    }
  };
  const readPattern = (tok, adjacent) => {
    const arm = open.at(-1);
    const { pattern } = arm;
    if (tok === '\n') pattern.comment = false;
    else if (pattern.comment) return;
    else if (tok.startsWith('#') && !adjacent) pattern.comment = true;
    else if (tok === 'esac' && !pattern.begun) {
      open.pop();
      split();
    } else if (tok === ')' && !pattern.depth) {
      arm.pattern = null;
      split();
    } else {
      if (tok === ')') pattern.depth--;
      else if (tok === '(' && pattern.begun) pattern.depth++;
      pattern.begun = true;
    }
  };
  const words = () => {
    const head = tokens.slice(0, HEAD);
    return pastPrefix(word ? [...head, word] : head).words;
  };
  const atStart = () => (!word || SHELL_KEYWORDS.has(word)) && !isTarget && !words().length;
  const openGroup = (type, more) => {
    flush();
    open.push({ type, group: true, ...more });
    split();
  };
  const keep = (tok) => {
    if (tok === '(' || tok === '{') open.push({ type: tok, beforeBlock: TAKES_PARENS.test(tokens[0] ?? word) });
    word += tok;
  };
  const opensBlock = (at, expected) => {
    const rest = command.slice(at, at + 200);
    if (/^\{[^\s{}]*(?:,|\.\.)[^\s{}]*\}/.test(rest)) return false;
    if (expected) return true;
    if (atStart()) return word !== '' || tokens.length > 0 || /^\{\s/.test(rest);
    if (!word && open.at(-1)?.arms) return true;
    const [head, ...args] = words();
    if (word && args.length) return false;
    return TAKES_BLOCK.test(head) || (CMDLET.test(head) && !/^\{\s*\}/.test(rest));
  };

  for (const { 0: tok, index } of command.matchAll(TOKEN)) {
    const adjacent = index === end;
    end = index + tok.length;
    if (!adjacent || OPERATOR.test(tok) || /^["']/.test(tok)) flush();
    if (open.at(-1)?.pattern) {
      readPattern(tok, adjacent);
      continue;
    }
    const expected = blockNext;
    blockNext = false;
    if (OPERATOR.test(tok)) {
      if (tok.length > 1 && tok[0] === ';' && lastOpen('case') >= 0) {
        open.length = lastOpen('case') + 1;
        open[open.length - 1] = { type: 'case', pattern: { depth: 0, begun: false, comment: false } };
      }
      split();
    } else if (/^["']/.test(tok)) add(tok);
    else if (tok === '(') {
      const named = words();
      if (/^\(\s*\)/.test(command.slice(index, index + 20)) && FUNCTION_NAME.test(named.at(-1) ?? '') && (named.length === 1 || (named.length === 2 && named[0] === 'function'))) {
        word = '';
        tokens.length = 0;
        definesFunction = true;
      } else if (atStart() && command[end] !== '(') openGroup('(', { scope: { parent: innermost() } });
      else {
        if (atStart()) flush();
        keep(tok);
      }
    } else if (tok === ')' && definesFunction) blockNext = true;
    else if (tok === '{' && opensBlock(index, expected)) {
      const head = (tokens[0] ?? word).toLowerCase();
      openGroup('{', { arms: head.startsWith('switch') });
      definesFunction = false;
    } else if (tok === ')' || tok === '}') {
      const at = lastOpen(tok === ')' ? '(' : '{');
      if (at >= 0 && open[at].group) {
        flush();
        open.length = at;
        split();
        blockNext = tok === ')';
      } else {
        keep(tok);
        blockNext = tok === ')' && Boolean(open[at]?.beforeBlock);
        if (at >= 0) open.length = at;
      }
    } else keep(tok);
    if (tok !== '(' && tok !== ')' && tok !== '\n') definesFunction = false;
  }
  flush();
  return segments;
}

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

// Each simple command as unquoted words, the program's bare name first, past env settings and wrappers
// (`timeout 60 pnpm add`, `node .../pnpm.cjs add`, `& pnpm add`) and into `bash -c "..."`. The shell keywords
// before it (`then`, `do`, `!`) are kept apart; a keyword with no command after it has empty `words`.
// `scope` is the subshell it runs in, for `commandsWithDir`.
export function keywordCommands(command, outer = null) {
  const out = [];
  for (const { tokens, scope } of commandSegments(command, outer)) {
    let { keywords, words } = pastPrefix(tokens);
    if (words.length) words = [toolName(words[0]), ...words.slice(1)];
    if (['bash', 'sh', 'zsh'].includes(words[0]) && words[1] === '-c' && words[2]) {
      out.push({ keywords, words: [], scope }, ...keywordCommands(words[2], scope));
    } else out.push({ keywords, words, scope });
  }
  return out.filter((c) => c.keywords.length || c.words.length);
}

export const simpleCommands = (command) => keywordCommands(command).flatMap(({ words }) => (words.length ? [words] : []));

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

const PUSH = new Set(['pushd', 'Push-Location']);
const POP = new Set(['popd', 'Pop-Location']);

// Each simple command with the directory it runs in, following `cd`/`Set-Location` from `cwd`. One inside a subshell
// doesn't move what comes after it.
export function commandsWithDir(command, cwd) {
  const dirs = new Map([[null, cwd]]);
  const pushed = [];
  return keywordCommands(withoutHeredocs(command)).flatMap(({ words, scope }) => {
    const entered = [];
    let known = scope;
    for (; !dirs.has(known); known = known.parent) entered.push(known);
    for (const s of entered) dirs.set(s, dirs.get(known));
    if (!words.length) return [];
    if (PUSH.has(words[0])) pushed.push(dirs.get(scope));
    if (CD.has(words[0]) && cdTarget(words)) dirs.set(scope, within(dirs.get(scope), cdTarget(words)));
    else if (POP.has(words[0]) && pushed.length) dirs.set(scope, pushed.pop());
    return [{ words, dir: dirs.get(scope) }];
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

// Text an agent is steered by or remembers. Other docs are left out: most edits to one carry no lesson.
const CONTEXT_FILE = /(?:^|\/)(?:CLAUDE(?:\.local)?|AGENTS|SKILL)\.md$/;
const INSTRUCTION_DIR = /(?:^|\/)(?:skills\/[^/]+|\.claude\/(?:rules|agents|commands)|\.claude[^/]*\/(?:projects\/[^/]+\/memory|agent-memory(?:-local)?))\//;
const isInstructionPath = (p) => CONTEXT_FILE.test(slash(p)) || (PROSE.test(p) && INSTRUCTION_DIR.test(slash(p)));

// The words of the first simple command that adds, removes or bumps a dependency, or null.
const dependencySegment = (command) => simpleCommands(withoutHeredocs(command)).find(changesDependencies) ?? null;

export const isDependencyCommand = (command) => dependencySegment(command) !== null;

export function isRepoConfigPath(filePath, home = homedir()) {
  const p = slash(filePath);
  const name = basename(p);
  if (p.toLowerCase().startsWith(`${slash(home).toLowerCase()}/.claude/`)) return false;
  if (name === '.gitignore' || name === '.mcp.json') return true;
  return /\/\.claude\/settings(\.local)?\.json$/.test(p);
}

export const shellCommand = (c) => (SHELL_TOOLS.has(c.name) && typeof c.input?.command === 'string' ? c.input.command : '');
export const editedPath = (c) => {
  const p = EDIT_TOOLS.has(c.name) ? c.input?.file_path ?? c.input?.notebook_path : '';
  return typeof p === 'string' ? p : '';
};
const fileLabel = (c) => `${c.name} ${basename(slash(editedPath(c)))}`;
const MANIFESTS = new Set(['package.json', 'pnpm-workspace.yaml', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod']);
const GITIGNORE_APPEND = />>?\s*["']?[^\s"';|&]*\.gitignore\b/;

// A PR opened (its body says whether the merge closes the card), or a card closed, merged, filed or moved (Jira
// transitions only count once twg reports a finish status; swf-card's verb already names one).
function cardCall([tool, area, verb, sub, ...rest]) {
  if ((tool === 'swf-card' && ['close', 'review', 'file'].includes(area)) || (tool === 'swf-change' && ['open-change', 'merge-change'].includes(area))) return { label: `${tool} ${area}` };
  if (tool === 'gh' && ((area === 'issue' && (verb === 'close' || verb === 'create')) || (area === 'pr' && ['create', 'new', 'merge'].includes(verb)))) return { label: `gh ${area} ${verb}` };
  if (tool === 'twg' && ['bb', 'bitbucket'].includes(area) && ['pull-requests', 'prs'].includes(verb) && ['create', 'merge'].includes(sub)) return { label: `twg bb pull-requests ${sub}` };
  if (tool !== 'twg' || area !== 'jira' || verb !== 'workitem') return null;
  if (sub === 'create') return { label: 'twg jira workitem create' };
  if (sub === 'transition' && rest.some((w) => w.startsWith('--transition-id'))) return { label: 'twg jira workitem transition', transition: true };
  return null;
}
export const firstCardCall = (c) => simpleCommands(withoutHeredocs(shellCommand(c))).map(cardCall).find(Boolean) ?? null;

const isSessionStart = (name) => /(^|__)start_session$/.test(String(name ?? ''));

// The first line of the block rules/on-demand/review.md tells a reviewer's brief to carry.
export const REVIEW_CHECKS = 'Repeated findings, check each:';
const FIXES_A_REVIEW = /^\W*(?:re-?)?(?:fix|build|apply|address|implement|plan|write)\b/i;

// "diff" anywhere, or "review one commit"; a bare "commit" would match every brief that says "do not commit".
const REVIEWS_A_CHANGE = /\bdiff\b|\breview(?:ing)? (?:\w+ )?commits?\b/i;

// A headless brief has no description, so its opening must give the reader the review as its own job: the role ("You are
// a fresh-context reviewer"), or a sentence that asks for one ("Review the diff", "Do an adversarial review of ..."). A
// review only mentioned is someone else's, or one that already happened. Past the first sentence, what is reviewed must be
// a change, so a builder told to review the helpers first stays a builder.
const OPENING = 300;
const NOT_THE_JOB = "(?!['’]?\\s+(?:findings?|comments?|feedback|notes|results?|fix(?:es)?|follow-?ups?|is|has|came|found|passed)\\b)";
const KIND = '(?:(?:[a-z]+-[a-z-]+|adversarial|independent|defensive|security|correctness|code|fresh|full|careful|thorough|quick|final),? (?:and )?){0,6}';
const ASKS = `(?:please )?(?:(?:do|run|perform) an? )?${KIND}review\\b${NOT_THE_JOB}`;
const ASSIGNS_A_REVIEW = [
  new RegExp(`\\byou(?:['’]re| are) (?:an? |the )?(?:(?!(?:an?|the|who|builder|writer|judge|fix\\w*)\\b)[\\w-]+,? ){0,6}review(?:er|ing)?\\b${NOT_THE_JOB}`, 'i'),
  new RegExp(`^\\W*${ASKS}`, 'i'),
  new RegExp(`(?:[.:!?)]\\s+|\\n)[\\s#*>-]*${ASKS}(?: [\\w'’-]+){0,5} (?:diff|branch|commits?|change|pr|pull request)\\b`, 'i'),
];
const opensAReview = (prompt) => ASSIGNS_A_REVIEW.some((re) => re.test(prompt.trimStart().slice(0, OPENING)));

// What starts a review of a change with a brief that lacks the checks: an agent call (issue #257), or the prompt a
// headless `claude -p` run was given, which its own UserPromptSubmit hook passes here (issue #413). Else null.
function bareReviewBrief({ name, input }) {
  const isPrompt = name === 'UserPromptSubmit';
  if (!isPrompt && name !== 'Agent' && name !== 'Task') return null;
  const description = String(input?.description ?? '');
  const prompt = String(input?.prompt ?? '');
  const isReview = isPrompt ? opensAReview(prompt) : /\breview\b/i.test(description) && !FIXES_A_REVIEW.test(description);
  if (!isReview || !REVIEWS_A_CHANGE.test(`${description}\n${prompt}`) || prompt.includes(REVIEW_CHECKS)) return null;
  return isPrompt ? 'claude -p review' : `${name} review`;
}

// An agent or session start that leaves out its model or its effort, so it would run at whatever its parent does (#390).
// A fork, a cloud session and an offer take neither, and any other agent type can name its own. Returns what started it.
const PLAIN_AGENTS = new Set([undefined, 'general-purpose', 'claude']);
function bareDispatch(c) {
  const i = c.input ?? {};
  const headless = simpleCommands(withoutHeredocs(shellCommand(c))).some(([tool, ...args]) => {
    const has = (...flags) => args.some((a) => flags.some((f) => a === f || a.startsWith(`${f}=`)));
    return tool === 'claude' && has('-p', '--print') && !(has('--model') && has('--effort'));
  });
  if (headless) return 'claude -p';
  if (i.model && i.effort) return null;
  if (c.name === 'Agent' || c.name === 'Task') return PLAIN_AGENTS.has(i.subagent_type) ? c.name : null;
  const takesBoth = !i.proposal_id && i.initiation !== 'offer' && i.context !== 'fork' && i.target !== 'cloud';
  return isSessionStart(c.name) && takesBoth ? 'start_session' : null;
}

// Prose that writes or removes text holding a "can't" (issue #361): a doc, note, ledger or memory file, by an edit or a
// shell command, a session's or subagent's brief, or a message to another session.
const CANT = /\bcan['’]?t\b|\bcannot\b|\bcan no longer\b/i;
export const PROSE = /\.(md|mdx|txt)$/i;
// A shell or inline Node write to a Markdown file (#380). A .txt target is left out: in a shell that is a log.
const MD_PATH = '(?:"[^"\\n]{0,300}\\.mdx?"|\'[^\'\\n]{0,300}\\.mdx?\'|[^\\s"\';|&<>()]{1,300}\\.mdx?(?![\\w.]))';
const SHELL_PROSE = new RegExp(`(?<!=)>>?\\s{0,5}${MD_PATH}|\\b(?:tee|Add-Content|Set-Content|Out-File)\\b[^\\n;|]{0,200}?${MD_PATH}`, 'i');
const SCRIPT_WRITE = /\b(?:append|write)File(?:Sync)?\s{0,5}\(/;
const writesProse = (command) => SHELL_PROSE.test(command) || (SCRIPT_WRITE.test(command) && /\.mdx?\b/i.test(command));
const MESSAGES = /^SendMessage$|(?:^|__)ccd_session_mgmt__send_message$/;
function cantClaim(c) {
  const input = c.input ?? {};
  const command = shellCommand(c);
  if (command) return CANT.test(command) && writesProse(command) ? `${c.name} write to a doc` : null;
  if (MESSAGES.test(String(c.name ?? ''))) return typeof input.message === 'string' && CANT.test(input.message) ? 'message to a session' : null;
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  const texts = (key) => edits.map((e) => e?.[key]).filter((t) => typeof t === 'string');
  if (PROSE.test(editedPath(c))) return [...texts('content'), ...texts('new_string'), ...texts('old_string')].some((t) => CANT.test(t)) ? fileLabel(c) : null;
  const brief = isSessionStart(c.name) || c.name === 'Agent' || c.name === 'Task';
  return brief && typeof input.prompt === 'string' && CANT.test(input.prompt) ? `${c.name.replace(/^mcp__\w+__/, '')} brief` : null;
}

// A result this long is a big output, to the `search` rule and to the usage scan's cost by call pattern.
export const BIG_OUTPUT_CHARS = 10_000;
const READS_OR_LISTS = /^(Read|Grep|Glob)$|(^|__)list_\w+$/;

// A script that starts several processes or workers whose loop only burns CPU (issue #292). Runs on every shell call
// and file write, so every scan is bounded and the cheap tests come first.
const CLOCK = '(?:Date\\.now\\(\\)|performance\\.now\\(\\)|process\\.hrtime(?:\\.bigint\\(\\)|\\(\\))?|time\\.(?:time|monotonic|perf_counter)\\(\\)|Get-Date|\\$SECONDS)';
const CLOCK_READ = new RegExp(CLOCK);
const START = '\\b(?:spawn|fork|execFile|Popen|Process|ProcessPoolExecutor)\\s{0,5}\\(|(?<![.\\w])exec\\s{0,5}\\(|(?<!\\bnew\\s{1,5})\\bPool\\s{0,5}\\(|\\bnew\\s{1,5}Worker\\s{0,5}\\(|\\bStart-(?:Job|ThreadJob|Process)\\b';
const STARTS = new RegExp(START);
const CORES = /\bcpus\(\)|\b(?:availableParallelism|hardwareConcurrency|cpu_count|nproc|NUMBER_OF_PROCESSORS|ProcessorCount)\b/;
// A counted repeat encloses a start: its gap holds no await, and no `;` or `}` that would end the repeated statement or
// block first.
const COUNTED = [
  'for\\s{0,5}\\([^;)\\n]{0,60};[^;)\\n]{0,60}(?:<|-l[te]\\b)[^;)\\n]{0,40};[^)\\n]{0,40}\\)',
  'foreach\\s{0,5}\\([^)\\n]{0,40}\\b\\d+\\.\\.\\d+\\s{0,5}\\)',
  'Array\\.from\\(\\s{0,5}\\{\\s{0,5}length\\s{0,5}:[^}\\n]{0,60}\\}',
  'Array\\([^)\\n]{1,40}\\)',
  '\\d+\\.\\.\\d+\\s{0,5}\\|',
  'for\\s{1,5}\\w+\\s{1,5}in\\s{1,5}range\\([^)\\n]{0,40}\\)',
].join('|');
const REPEATED = new RegExp(`\\b(?:${COUNTED})(?:(?!\\bawait\\b)[^;{}]){0,100}?(?:\\{(?:(?!\\bawait\\b)[^}]){0,200}?)?(?:${START})|(?:${START})[^\\n]{0,100}\\bfor\\s{1,5}\\w+\\s{1,5}in\\s{1,5}range\\(`);
// A shell for loop whose own body backgrounds with a single &; a done that isn't followed (past closers) by & ends the search.
const FANOUT_BODY = '(?:(?!\\bdone\\b(?![ \\t)};"\']{0,10}&))[\\s\\S]){0,300}?(?<![&>])&(?![&>])';
const SHELL_FANOUT = new RegExp(`\\bfor\\s{1,5}\\w+\\s{1,5}in\\s[^;\\n]{0,100}[;\\n]\\s{0,20}do\\b${FANOUT_BODY}|\\bfor\\s{0,5}\\(\\([^)\\n]{0,60}\\)\\)\\s{0,5}[;\\n]\\s{0,20}do\\b${FANOUT_BODY}`);
const ENDLESS = /^\s{0,20}(?:true|1|!0|\$true)\s{0,20}$/;
const JS_HEAD = /\b(while|for)\s{0,5}\(/g;
const PY_HEAD = /\bwhile\s{1,5}([^\n:{}]{1,80}):/g;
const SHELL_LOOP = new RegExp(`\\bwhile\\s{1,5}(?:true|:|\\[[^\\]\\n]{0,80}${CLOCK}[^\\]\\n]{0,80}\\])\\s{0,20}(?:;\\s{0,20})?do\\b((?:(?!\\bdone\\b)[\\s\\S]){0,300})\\bdone\\b`, 'g');
// Maths, a clock read or hashing; any other call (a sleep, a read, a queue take) is work or waiting.
const CALL = /([\w$.[\]:]+)\s{0,5}\(/g;
const SAFE_CALL = /^(?:for|while|if|switch|range|Array)$|^\[?[Mm]ath\]?(?:\.|::)|^hashlib\.|(?:^|[.:])(?:now|hrtime|bigint|time|monotonic|perf_counter|createHash|update|digest|pbkdf2Sync|scryptSync|fill|AddSeconds|AddMinutes|AddMilliseconds)$/;
const SHELL_MATHS = /^\s*(?::|true|\(\(.*\)\)|let\s.*|\w+=(?:\$\(\(.*\)\)|\S*))?\s*$/;

// The text from `at` up to the bracket closing the one opened just before it, and the index after it; null past `max`.
function enclosed(text, at, open, close, max) {
  for (let i = at, depth = 1; i < Math.min(text.length, at + max); i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close && !--depth) return [text.slice(at, i), i + 1];
  }
  return null;
}

// Each endless or clock-timed loop as [condition, body, isShell]. A body that doesn't fit its bound is unknown, so skipped.
function* loops(text) {
  for (const m of text.matchAll(JS_HEAD)) {
    const head = enclosed(text, m.index + m[0].length, '(', ')', 120);
    if (!head) continue;
    const parts = head[0].split(';');
    const test = m[1] === 'for' ? parts[1] : head[0];
    if (parts.length !== (m[1] === 'for' ? 3 : 1) || !(ENDLESS.test(test) || (m[1] === 'for' && !test.trim()) || CLOCK_READ.test(test))) continue;
    let i = head[1];
    while (i < head[1] + 20 && /\s/.test(text[i])) i++;
    if (text[i] === '{') {
      const body = enclosed(text, i + 1, '{', '}', 300);
      if (body) yield [head[0], body[0], false];
    } else if (!(m[1] === 'while' && /\}\s{0,20}$/.test(text.slice(Math.max(0, m.index - 20), m.index)))) {
      const statement = text[i] === ';' ? [''] : /^[^;"'`\n{}]{1,200}(?=[;\n"'`]|$)/.exec(text.slice(i, i + 201));
      if (statement) yield [head[0], statement[0], false];
    }
  }
  for (const m of text.matchAll(PY_HEAD)) {
    if (!/^(?:True|1)$/.test(m[1].trim()) && !CLOCK_READ.test(m[1])) continue;
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 1600).split('\n');
    const body = [rest[0]];
    let known = true;
    for (let n = 0, j = 1; j < rest.length && /^(?:[ \t]|$)/.test(rest[j]); j++) {
      if (/\S/.test(rest[j]) && ++n > 6) known = false;
      body.push(rest[j]);
    }
    if (known) yield [m[1], body.join('\n'), false];
  }
  for (const m of text.matchAll(SHELL_LOOP)) yield ['', m[1], true];
}

function burnsCpu(head, body, shell) {
  const all = `${head} ${body}`;
  if (/\b(?:await|yield)\b/.test(all)) return false;
  if (/\b(?:break|return)\b/.test(body) && !CLOCK_READ.test(all)) return false;
  if (shell) return body.split(/[;\n]/).every((s) => SHELL_MATHS.test(s));
  if (/\b[A-Z][a-z]+-[A-Z]\w+/.test(all.replaceAll('Get-Date', ''))) return false;
  return [...all.matchAll(CALL)].every(([, name]) => SAFE_CALL.test(name));
}

function startsBurners(text) {
  const fanout = SHELL_FANOUT.test(text);
  if (!fanout && !STARTS.test(text)) return false;
  if (!fanout && !CORES.test(text) && !REPEATED.test(text)) return false;
  for (const [head, body, shell] of loops(text)) if (burnsCpu(head, body, shell)) return true;
  return false;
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
      if (simpleCommands(withoutHeredocs(shellCommand(c))).some(([tool, a, b]) => tool === 'claude' && a === 'plugin' && b === 'install')) return 'claude plugin install';
      return GITIGNORE_APPEND.test(shellCommand(c)) ? '>> .gitignore' : null;
    },
  },
  lessons: { call: (c) => (isInstructionPath(editedPath(c)) ? fileLabel(c) : null) },
  sessions: { call: (c) => (isSessionStart(c.name) ? 'start_session' : null), refuse: true },
  dispatch: {
    call: (c) => {
      const started = bareDispatch(c);
      return started && `${started} with no model or effort`;
    },
    refuse: true,
  },
  'tool-facts': { call: cantClaim },
  review: { call: bareReviewBrief, refuse: true },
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
