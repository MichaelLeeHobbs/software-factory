<#
Read-only scan for stray dev processes. Prints one line per process tree.
Usage: pwsh -NoProfile -File stray-scan.ps1 [-Names 'mytool,grep'] [-All]
  -Names  extra executable names (comma-separated, no .exe) to treat as dev processes
  -All    also list trees owned by a live Claude session or app (hidden by default)

Columns:
  Verdict  ORPHAN  = its launcher is gone (parent missing, or the PID was reused by a
                     newer process), it's over 2 hours old and idle: nothing will stop it
           ORPHAN? = launcher gone but young (<2 h) or busy: often a live Claude
                     background task. Check before killing.
           OWNED   = a live claude.exe / Code / terminal / app is still its ancestor
  Owner    the first live ancestor that matters (claude.exe#pid, Code.exe#pid, ...)
  Age      hours since the tree's root started
  CPU%     share of ALL cores over a 3-second sample (1 busy core = 100/cores)
#>
param([string]$Names = '', [switch]$All)

$extra = @($Names -split ',' | Where-Object { $_ } | ForEach-Object { [regex]::Escape($_.Trim()) })
$base  = 'node|npm|pnpm|npx|bun|deno|esbuild|tsx|cmd|bash|sh|grep|tail|sleep|cat|java|python|pythonw|uv|uvx|dotnet|postgres|redis-server|chrome-headless-shell|headless_shell|docker'
$dev   = '^(' + (@($base) + $extra -join '|') + ')\.exe$'
$ownerNames = '^(claude|Claude|Code|WindowsTerminal|explorer|ChatGPT|Docker Desktop|services|svchost)\.exe$'
$skipCmd = '\\Docker\\Docker\\resources|\\Microsoft VS Code\\|\\AnthropicClaude\\|\\Claude\\claude-code\\'

$procs = Get-CimInstance Win32_Process
$byId = @{}; foreach ($p in $procs) { $byId[[int]$p.ProcessId] = $p }
$kids = @{}; foreach ($p in $procs) { $kids[[int]$p.ParentProcessId] += @($p) }
$cores = [Environment]::ProcessorCount

# CPU sample
$cpu0 = @{}; Get-Process | ForEach-Object { if ($null -ne $_.CPU) { $cpu0[$_.Id] = $_.CPU } }
Start-Sleep -Seconds 3
$cpuPct = @{}; Get-Process | ForEach-Object { if ($cpu0.ContainsKey($_.Id)) { $cpuPct[$_.Id] = 100 * ($_.CPU - $cpu0[$_.Id]) / 3 / $cores } }

$ports = @{}
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $ports[[int]$_.OwningProcess] += @($_.LocalPort) }

function LiveParent($p) {
  $par = $byId[[int]$p.ParentProcessId]
  if (-not $par -or $par.CreationDate -gt $p.CreationDate) { return $null }   # gone, or PID reused
  $par
}
function IsDev($p) { $p -and $p.Name -match $dev -and ([string]$p.CommandLine) -notmatch $skipCmd }
function Desc($id) { foreach ($c in $kids[[int]$id]) { if ($c.ProcessId -ne $id -and $c.CreationDate -ge $byId[[int]$id].CreationDate) { $c; Desc $c.ProcessId } } }
function Owner($p) {
  $cur = $p
  for ($i = 0; $i -lt 15; $i++) {
    $par = LiveParent $cur
    if (-not $par) { return 'GONE' }
    if ($par.Name -match $ownerNames) { return "$($par.Name)#$($par.ProcessId)" }
    $cur = $par
  }
  'deep'
}

$roots = $procs | Where-Object { (IsDev $_) -and -not (IsDev (LiveParent $_)) }
$now = Get-Date
$rows = foreach ($r in $roots) {
  $tree = @($r) + @(Desc $r.ProcessId)
  $owner = Owner $r
  $text = ($tree | ForEach-Object { [string]$_.CommandLine }) -join ' '
  $ageH = ($now - $r.CreationDate).TotalHours
  $treeCpu = ($tree | ForEach-Object { $cpuPct[[int]$_.ProcessId] } | Measure-Object -Sum).Sum
  # Claude runs background tasks detached: the launching shell exits, so a live task
  # looks orphaned. Young or busy orphans are flagged ORPHAN? for a closer look.
  $verdict = if ($owner -ne 'GONE') { 'OWNED' }
             elseif ($ageH -lt 2 -or $treeCpu -ge 0.5) { 'ORPHAN?' }
             else { 'ORPHAN' }
  if ($verdict -eq 'OWNED' -and -not $All) { continue }
  $where = if ($text -match '([A-Za-z]:[\\/][^ "]*?worktrees[\\/][^\\/ "]+)') { $matches[1] }
           elseif ($text -match '([A-Za-z]:[\\/]src[\\/][^\\/ "]+[\\/][^\\/ "]+)') { $matches[1] }
           elseif ($text -match '(Temp[\\/][^\\/ "]+)') { $matches[1] } else { '' }
  $pp = @(); foreach ($t in $tree) { if ($ports[[int]$t.ProcessId]) { $pp += $ports[[int]$t.ProcessId] } }
  $c = ([string]$r.CommandLine) -replace '\s+', ' '
  [pscustomobject]@{
    Verdict = $verdict
    Pid     = $r.ProcessId
    Owner   = $owner
    AgeH    = [math]::Round($ageH, 1)
    N       = $tree.Count
    MB      = [math]::Round((($tree | Measure-Object WorkingSetSize -Sum).Sum) / 1MB)
    'CPU%'  = [math]::Round($treeCpu, 1)
    Ports   = ($pp | Sort-Object -Unique) -join ','
    Where   = $where
    Cmd     = $c.Substring(0, [math]::Min(110, $c.Length))
  }
}
$rows | Sort-Object Verdict, AgeH -Descending | Format-Table -AutoSize | Out-String -Width 320
$o = @($rows | Where-Object Verdict -eq 'ORPHAN')
$q = @($rows | Where-Object Verdict -eq 'ORPHAN?')
"ORPHAN trees: $($o.Count) ($(($o | Measure-Object N -Sum).Sum) processes, $(($o | Measure-Object MB -Sum).Sum) MB)   ORPHAN? (young or busy, check first): $($q.Count)   cores: $cores"
