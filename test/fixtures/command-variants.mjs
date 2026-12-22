// Other spellings of one command that must get the same verdict as the command itself (#358). A check that matches
// a command or pattern runs its cases through `verdictMismatches`, so a form it misses fails a test, not a review.

// How a shell can wrap or spell the program. The command parser (`simpleCommands`) pins these once; a guard with
// its own parser runs them too. A form returns null where it can't apply to the command.
const KEYWORDS = new Set(['while', 'until', 'for', 'if', 'case', 'do', 'function', 'select', 'time', 'true', 'false', 'cd']);
// A form that wraps or renames the program applies only where the command starts with one.
const program = (c) => /^[A-Za-z][\w.-]*(?=\s|$)/.test(c) && !KEYWORDS.has(c.split(/\s/)[0]);
const onProgram = (spell) => (c) => (program(c) ? spell(c) : null);

export const SHELL_FORMS = {
  'env setting': onProgram((c) => `CI=1 ${c}`),
  'quoted env setting': onProgram((c) => `A="x y" ${c}`),
  'quoted env setting after another (#288)': onProgram((c) => `CI=1 A="x y" ${c}`),
  'env wrapper (#410)': onProgram((c) => `env CI=1 ${c}`),
  'timeout wrapper': onProgram((c) => `timeout 60 ${c}`),
  'after cd': (c) => `cd . && ${c}`,
  'after another command': (c) => `true; ${c}`,
  'program with .exe': onProgram((c) => c.replace(/^(\S+)/, '$1.exe')),
  'program by path': onProgram((c) => c.replace(/^(\S+)/, '/usr/bin/$1')),
  'inside bash -c': (c) => (c.includes("'") ? null : `bash -c '${c}'`),
  // A newline ends the command, so a heredoc's closing word still stands alone.
  'after a condition (#398)': (c) => `if true; then ${c}\nfi`,
  'as a condition (#398)': (c) => `if ${c}\nthen true; fi`,
  'in a brace group (#398)': (c) => `{ ${c}\n}`,
  'negated (#398)': (c) => `! ${c}`,
  'timed (#398)': onProgram((c) => `time -p ${c}`),
  // `((` opens arithmetic, so a command that is itself a subshell has no such spelling.
  'in a subshell (#406)': (c) => (c.startsWith('(') ? null : c.includes('\n') ? `(${c}\n)` : `(${c})`),
  'in a subshell after cd (#406)': (c) => (c.includes('\n') ? null : `(cd . && ${c})`),
  'in a case arm (#406)': (c) => `case $b in main) ${c}\n;; esac`,
  'in a later case arm (#406)': (c) => `case $b in\n  # a) comment\n  (a|b) true ;;\n  *) ${c}\nesac`,
  'in a function body (#406)': (c) => `f() { ${c}\n}`,
  'in a function keyword body (#406)': (c) => `function f { ${c}\n}`,
  'extra spaces': (c) => (/["'\n]/.test(c) ? null : c.replace(/ /g, '  ')),
};

// How the same arguments can be spelled: `--flag=value` and `--flag value`, and a quoted plain word. Both flag forms
// apply only to the `valueFlags` a case names: for a flag whose value is optional (`--force-with-lease=main`) the
// two spellings mean different commands.
const CLOSERS = new Set(['done', 'fi', 'esac', 'then', 'do', 'else', '}', ')']);
const quotable = (c) => {
  const last = c.split(' ').at(-1);
  return c.includes(' ') && /^[\w./:-]+$/.test(last) && !CLOSERS.has(last);
};
const splitFlag = (c, f) => c.replace(new RegExp(`(\\s${f})=(\\S+)`), '$1 $2');
const joinFlag = (c, f) => c.replace(new RegExp(`(\\s${f}) (?!-)(\\S+)`), '$1=$2');
const eachFlag = (change) => (c, { valueFlags = [] }) => {
  const out = valueFlags.reduce(change, c);
  return out === c ? null : out;
};
export const ARGUMENT_FORMS = {
  '--flag value as --flag=value': eachFlag(joinFlag),
  '--flag=value as --flag value': eachFlag(splitFlag),
  'last word double-quoted': (c) => (quotable(c) ? c.replace(/ (\S+)$/, ' "$1"') : null),
  'last word single-quoted': (c) => (quotable(c) ? c.replace(/ (\S+)$/, " '$1'") : null),
};

// PowerShell reads a cmdlet's name and parameters in any case, and Windows a program's name; a native program's
// arguments keep theirs.
const cmdlet = (c) => /^[A-Za-z]+-[A-Za-z]+(?=\s|$)/.test(c);
const firstWord = (c, change) => c.replace(/^[A-Za-z][\w.-]*/, change);
const parameters = (c, change) => (cmdlet(c) ? c.replace(/(\s)(-[A-Za-z]\w*)/g, (m, s, p) => s + change(p)) : c);
export const POWERSHELL_FORMS = {
  'lower-case name and parameters': (c) => parameters(firstWord(c, (w) => w.toLowerCase()), (p) => p.toLowerCase()),
  'upper-case name and parameters': (c) => parameters(firstWord(c, (w) => w.toUpperCase()), (p) => p.toUpperCase()),
  'after another statement': (c) => `$x = 1; ${c}`,
};

// A PowerShell block around the command: for a check built on `simpleCommands`. A guard with its own PowerShell parser
// can give a loop's body another verdict than the bare command.
export const POWERSHELL_BLOCK_FORMS = {
  'in an if block (#406)': (c) => `if (Test-Path x) { ${c} }`,
  'in an if block, no spaces (#406)': (c) => `if(Test-Path x){${c}}`,
  'in an else block (#406)': (c) => `if ((Test-Path x) -and (Test-Path y)) { $true } else { ${c} }`,
  'in a foreach block (#406)': (c) => `foreach ($b in $list) { ${c} }`,
  'in a for block (#406)': (c) => `for ($i=0; $i -lt 3; $i++) { ${c} }`,
  'in a try block (#406)': (c) => `try { ${c} } catch { $true }`,
  'in a catch block (#406)': (c) => `try { $true } catch [Exception] { ${c} }`,
  'in a ForEach-Object block (#406)': (c) => `1..3 | ForEach-Object { ${c} }`,
  'in a switch arm (#406)': (c) => `switch ($b) { 'main' { ${c} } }`,
};

// Each form's spelling of `command`, leaving out forms that don't apply or change nothing.
export function commandVariants(command, { forms = { ...SHELL_FORMS, ...ARGUMENT_FORMS }, valueFlags = [] } = {}) {
  return Object.entries(forms).flatMap(([form, spell]) => {
    const variant = spell(command, { valueFlags });
    return variant === null || variant === command ? [] : [{ form, command: variant }];
  });
}

// The variants whose verdict differs from the command's own: assert this is [] for each case a check decides.
export function verdictMismatches(command, verdict, options) {
  const want = JSON.stringify(verdict(command));
  return commandVariants(command, options).flatMap(({ form, command: variant }) => {
    const got = JSON.stringify(verdict(variant));
    return got === want ? [] : [{ form, command: variant, got, want }];
  });
}
