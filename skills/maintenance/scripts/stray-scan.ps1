<#
Read-only scan for stray dev processes. Prints one line per process tree.
Usage: pwsh -NoProfile -File stray-scan.ps1 [-Names 'mytool,grep'] [-All] [-Snapshot <file.json>]
  -Names     extra executable names (comma-separated, no .exe) to treat as dev processes
  -All       also list trees owned by a live Claude session or app (hidden by default)
  -Snapshot  read processes from a JSON array (ProcessId, ParentProcessId, Name, CommandLine,
             CreationDate, WorkingSetSize, optional CpuPct) instead of the live system;
             no CPU sample, no ports. For tests and for replaying a capture.

Columns:
  Verdict  ORPHAN  = the root's own parent is gone (missing, or its PID was reused by a
                     newer process), it's over 2 hours old and idle: nothing will stop it
           ORPHAN? = parent gone but young (<2 h), busy (often a live Claude background
                     task) or holding a live app (a browser it launched), or the parent is
                     alive but no known app is above it. Check first.
           OWNED   = a live claude.exe / Code / terminal / browser / app is still its ancestor
  Owner    the first live ancestor that matters (claude.exe#pid, Code.exe#pid, ...);
           parent:<name>#pid when only the live direct parent is known
  Age      hours since the tree's root started
  CPU%     share of ALL cores over a 3-second sample (1 busy core = 100/cores)
#>
param([string]$Names = '', [switch]$All, [string]$Snapshot = '')

$extra = @($Names -split ',' | Where-Object { $_ } | ForEach-Object { [regex]::Escape($_.Trim()) })
$base  = 'node|npm|pnpm|npx|bun|deno|esbuild|tsx|cmd|bash|sh|grep|tail|sleep|cat|java|python|pythonw|uv|uvx|dotnet|postgres|redis-server|chrome-headless-shell|headless_shell|docker'
$dev   = '^(' + (@($base) + $extra -join '|') + ')\.exe$'
# Browsers start extension native-messaging hosts as `cmd /c host.exe` trees under the browser process.
$ownerNames = '^(claude|Claude|Code|WindowsTerminal|explorer|ChatGPT|Docker Desktop|services|svchost|chrome|msedge|brave|firefox|vivaldi|opera)\.exe$'
$skipCmd = '\\Docker\\Docker\\resources|\\Microsoft VS Code\\|\\AnthropicClaude\\|\\Claude\\claude-code\\'

$cores = [Environment]::ProcessorCount
$cpuPct = @{}
$ports = @{}
if ($Snapshot) {
  $procs = @(Get-Content -Raw $Snapshot | ConvertFrom-Json | ForEach-Object {
    $_.CreationDate = [datetime]$_.CreationDate
    if ($null -ne $_.CpuPct) { $cpuPct[[int]$_.ProcessId] = [double]$_.CpuPct }
    $_
  })
} else {
  $procs = Get-CimInstance Win32_Process
  $cpu0 = @{}; Get-Process | ForEach-Object { if ($null -ne $_.CPU) { $cpu0[$_.Id] = $_.CPU } }
  Start-Sleep -Seconds 3
  Get-Process | ForEach-Object { if ($cpu0.ContainsKey($_.Id)) { $cpuPct[$_.Id] = 100 * ($_.CPU - $cpu0[$_.Id]) / 3 / $cores } }
  Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $ports[[int]$_.OwningProcess] += @($_.LocalPort) }
}
$byId = @{}; foreach ($p in $procs) { $byId[[int]$p.ProcessId] = $p }
$kids = @{}; foreach ($p in $procs) { $kids[[int]$p.ParentProcessId] += @($p) }

function LiveParent($p) {
  $par = $byId[[int]$p.ParentProcessId]
  if (-not $par -or $par.CreationDate -gt $p.CreationDate) { return $null }   # gone, or PID reused
  $par
}
function IsDev($p) { $p -and $p.Name -match $dev -and $p.Name -notmatch $ownerNames -and ([string]$p.CommandLine) -notmatch $skipCmd }
function Desc($id) { foreach ($c in $kids[[int]$id]) { if ($c.ProcessId -ne $id -and $c.CreationDate -ge $byId[[int]$id].CreationDate) { $c; Desc $c.ProcessId } } }
# Only the root's own parent decides GONE: a live editor or session whose own launcher has exited
# (explorer restarted, app relaunched) still owns what it started.
function Owner($p) {
  $first = LiveParent $p
  if (-not $first) { return 'GONE' }
  $cur = $first
  for ($i = 0; $i -lt 15 -and $cur; $i++) {
    if ($cur.Name -match $ownerNames) { return "$($cur.Name)#$($cur.ProcessId)" }
    $cur = LiveParent $cur
  }
  "parent:$($first.Name)#$($first.ProcessId)"
}

$roots = $procs | Where-Object { (IsDev $_) -and -not (IsDev (LiveParent $_)) }
$now = (Get-Date).ToUniversalTime()
$rows = foreach ($r in $roots) {
  $tree = @($r) + @(Desc $r.ProcessId)
  $owner = Owner $r
  $text = ($tree | ForEach-Object { [string]$_.CommandLine }) -join ' '
  $ageH = ($now - $r.CreationDate.ToUniversalTime()).TotalHours
  $treeCpu = ($tree | ForEach-Object { $cpuPct[[int]$_.ProcessId] } | Measure-Object -Sum).Sum
  # Claude runs background tasks detached: the launching shell exits, so a live task
  # looks orphaned. Young or busy orphans are flagged ORPHAN? for a closer look.
  # A browser or editor a dev shell launched is the human's app now: killing the tree would take it too.
  $holdsApp = @($tree | Where-Object { $_.Name -match $ownerNames }).Count -gt 0
  $verdict = if ($owner -eq 'GONE') { if ($ageH -lt 2 -or $treeCpu -ge 0.5 -or $holdsApp) { 'ORPHAN?' } else { 'ORPHAN' } }
             elseif ($owner -like 'parent:*') { 'ORPHAN?' }
             else { 'OWNED' }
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
