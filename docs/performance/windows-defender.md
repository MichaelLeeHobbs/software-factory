# Windows Defender CPU

Two machines have been measured, called **the unmanaged Windows 10 machine** and **the managed Windows 11 machine** below; [Evidence](#evidence) describes both. A number from one says nothing certain about the other.

## Symptom

The machine is busy but no dev process accounts for it, and it gets worse while tests run or many agent sessions work. The load is in Defender: `MsMpEng` (the antivirus engine) and, on a machine with Defender for Endpoint, `MsSense` (its sensor). `Get-Process` shows 0 CPU for `MsMpEng`, so it is easy to miss.

## How to measure

Measure before changing anything, and take three samples per change.

| What | Command | Admin |
|---|---|---|
| Defender's CPU | `Get-Counter '\Process(MsMpEng)\% Processor Time'` | No |
| The sensor's CPU (Defender for Endpoint) | `Get-Counter '\Process(MsSense)\% Processor Time'` | No |
| Where scan time goes | `New-MpPerformanceRecording`, then `Get-MpPerformanceReport` | Yes |
| Process launches | the `Win32_ProcessStartTrace` WMI event | Yes |
| Cloud lookups | event 2010 in Defender's operational log | Not recorded |
| Dev Drive enabled, and Defender's filter attached by policy | `fsutil devdrv query` | No |
| One Dev Drive's trusted flag | `fsutil devdrv query <drive>:` | Yes |

### CPU per launch

This is the method that found the cause on the unmanaged Windows 10 machine:

1. Rule out a running scan and recent detections.
2. Compare the performance recording's scan time with the CPU-seconds `MsMpEng` used over the same window. Scan time far below CPU-seconds means file scans aren't the cost.
3. Count process launches with `Win32_ProcessStartTrace` (admin).
4. Divide Defender's CPU-seconds by the launches to get CPU per launch.
5. Take three samples per change.

### Reading the numbers

- **Defender's CPU.** `MsMpEng` is a protected process, so only the performance counter shows its load. Divide the counter by the core count for its share of the whole machine. Take two or more samples.
- **The sensor first.** On a Defender for Endpoint machine, read `MsSense` before tuning antivirus exclusions: it can be the bigger cost, and exclusions don't touch it.
- **Where scan time goes.** Record to a file, then run `Get-MpPerformanceReport` on it with `-TopFiles`, `-TopProcesses`, `-TopExtensions` and `-TopPaths`. It shows whether the cost sits in particular paths (Temp, `~/.claude`) or processes, and whether a process exclusion actually matches.
- **Launches.** Don't poll `Win32_Process` as a way around needing admin: it misses short-lived hook processes and undercounts.
- **Cloud lookups.** Check these before blaming cloud protection for slow builds.
- **Dev Drive performance mode.** It needs the drive to be trusted. Without admin, infer it from ReFS plus `PerformanceModeStatus: 1` and `AllowSwitchToAsyncInspection: True` in `Get-MpComputerStatus`, and say it's inferred.
- **Exclusions on a managed machine.** With `HideExclusionsFromLocalUsers` set, `Get-MpPreference` hides exclusions from non-admins. Those set through MDM are still readable under `HKLM\SOFTWARE\Microsoft\PolicyManager\providers\<id>\default\Device\Defender`. Ones an admin added locally don't show there.

### Worth checking while you're in there

None of these is a CPU cause, but the same look turns them up:

- **Conflicting policy sources.** Tamper protection logs each write it ignores as event 5013. The same setting toggling every few hours points to an old GPO or management agent conflicting with the MDM policy. Tamper protection holds it, but the setting would take effect if tamper protection were ever turned off. Report it to whoever manages the machine.
- **Malformed exclusion entries**, such as one with a stray trailing quote, match nothing and are clutter.
- **Network protection** can block an agent's connectors. That is a policy choice, not a performance issue, but it explains connector failures.

## Root cause

**`MsMpEng` pays for process launches, not file scans.** On the unmanaged Windows 10 machine a 90 s performance trace attributed about 1.5 s to file scans while `MsMpEng` used about 37 CPU-seconds. Its CPU tracked launches, at 21–33 ms each. The launches were mostly `node`, `conhost`, `bash` and `git`: 66–92 a second during `node --test`, with `conhost` alone about 40% of them. Dev-folder path exclusions were on at the time, so the file-scan share could be higher on a machine without them.

**On a Defender for Endpoint machine the sensor adds its own cost.** `MsSense` and `SenseNDR` record every process start. On the managed Windows 11 machine, in two samples with the machine 43–55% busy, the sensor used 0.86–0.92 core against 0.52–0.61 core for `MsMpEng`. CPU per launch wasn't measured there.

## Levers

Start with the narrow ones: fewer launches, then a Dev Drive. They leave every file scanned. A process exclusion is the only lever measured to cut `MsMpEng`'s cost per launch (with dev-folder path exclusions already on), but it widens exposure the most, so it comes last and is a decision for whoever owns the machine's security.

| Lever | Effect | Security trade-off | Verified |
|---|---|---|---|
| Fewer launches | The only lever that reduces both `MsMpEng`'s launch cost and the sensor's | None | Not tested: Defender's CPU wasn't compared before and after. See [#270](https://github.com/MichaelLeeHobbs/software-factory/issues/270) (five PreToolUse hook processes per shell call, since cut to one) and [#271](https://github.com/MichaelLeeHobbs/software-factory/issues/271) (`npm test` at about 92 launches a second, since cut to about half as many processes) |
| Dev Drive in performance mode | The main lever for file I/O; nothing per process launch | Low: files are still scanned, just not blocking | In use on the managed Windows 11 machine; no before and after recorded |
| Load caps (the capacity gate) and stray-process cleanup | Keep Defender's share from stacking onto a saturated machine; orphaned node trees stop churning files | None | Not tested |
| For scheduled scans: a CPU cap (`AvgCPULoadFactor`), low CPU priority, idle-only at night | Keeps them out of working hours | Low | Not tested |
| Process exclusions for `node.exe`, `git`, `bash` and `conhost.exe` | Cut `MsMpEng`'s cost per launch; nothing for the sensor | **Highest**: see below | On the unmanaged Windows 10 machine: 21–33 ms per launch down to 8–9 ms with node, git and bash, and to 2.5–5 ms with `conhost.exe` added. Dev-folder path exclusions were on throughout |

### What a process exclusion gives up

On-access scanning stops for every file that process opens, on any drive, and node runs third-party package code. The Windows 10 result shows that these exclusions work, not that they are safe. If one is used anyway, pin it to the one node install in use, never a wildcard over every version, and confirm with a performance recording that it matches.

### Hot paths

| Path | Recommended handling | Why |
|---|---|---|
| Repos, worktrees, `node_modules`, `.git` | On a Dev Drive in performance mode | Async scanning, no exclusion needed |
| Package caches (pnpm store, `npm_config_cache`, `UV_CACHE_DIR`, Trivy) | Move onto the Dev Drive with env vars | Same; a cache left on `C:` gets blocking scans |
| Temp (`TEMP`/`TMP`), agent scratchpads, build temp | Point at a folder on the Dev Drive if the performance report shows Temp is hot | Narrow, no exclusion: files are still scanned, asynchronously. Watch for tools that assume Temp is on `C:` |
| `~/.claude` (transcripts, plugins, state) | Leave scanned | Small append-heavy files, low cost, and it holds plugin code that runs |
| Claude Code binaries, Playwright browsers, Git for Windows | Leave scanned | Executables, read mostly at launch |
| Docker/WSL vhdx | Measure before acting; don't exclude by default | One huge file; excluding it hides everything inside |

### Don't add

Don't add exclusions for `node_modules`, worktrees, `.git`, `~/.claude`, Temp, the package stores or the Docker vhdx. The Dev Drive covers the first ones cheaply; the rest hold executable code or are too broad.

## What didn't help

- **Path exclusions for the Git and nodejs install folders** gave no improvement on the unmanaged Windows 10 machine. That is all the test covered: broad dev-folder path exclusions and the node, git and bash process exclusions were already on.
- **Path exclusions for dev folders** haven't been shown to help or not: their effect per launch is unmeasured. Removing them later, with the process exclusions on, went with a rise of about 0.1 core in `MsMpEng` once settled, under ordinary work rather than a controlled load. Path and extension exclusions for dev folders hide the tree from on-access scanning, so avoid both on security grounds.
- **Antivirus exclusions of any kind, for the sensor.** They don't affect `MsSense`. Only fewer launches, or a sensor-side setting by the endpoint admin, would.
- **Dev Drive performance mode, for launch cost.** It speeds up file I/O only.
- **Looking at cloud protection.** On the managed Windows 11 machine every cloud lookup in about 36 h was for Defender's own signature data, none for dev files, so it added no build latency.

## Open questions

- What does a launch cost with no exclusions at all? A true no-exclusions baseline was never measured: the 21–33 ms figure had dev-folder path exclusions on.
- What do dev-folder path exclusions save under a controlled load?
- Does Defender match a process exclusion through an nvm symlink? Node often runs through the link while the exclusion names the target path. Unverified; a performance recording settles it.
- What do the remaining 2.5–5 ms or so per launch consist of?
- Do the results hold on other Defender versions?

## Evidence

### 2026-12-16: unmanaged Windows 10

8 cores, not managed, about 30 Claude Code sessions. Windows 10 has no Dev Drive. Defender version not recorded.

- 90 s performance trace: about 1.5 s of file scans, about 37 CPU-seconds used by `MsMpEng`.
- Launches: 66–92 a second during `node --test`, mostly `node`, `conhost`, `bash` and `git`; `conhost` alone about 40%.

| Exclusions, on top of the dev-folder path exclusions | `MsMpEng` CPU per launch |
|---|---|
| None added | 21–33 ms |
| Paths: the Git and nodejs install folders only, with the node, git and bash process exclusions already on | No improvement |
| Processes: node, git, bash | 8–9 ms |
| Processes: node, git, bash, `conhost.exe` | 2.5–5 ms |

Corrected 2026-12-22: the first two rows read "None" and "Paths". Defender's change log (event 5007) shows path exclusions for the folder holding the repos, the Claude temp folder, `~/.claude` and the nvm folder added months earlier and none removed. It also shows the install-folder paths going in about 6 minutes after the node, git and bash process exclusions and coming out about 2 minutes later. So no row is a no-exclusions baseline, and the install-folder paths were tried with those process exclusions already on ([#387](https://github.com/MichaelLeeHobbs/software-factory/issues/387)).

### 2026-12-21: unmanaged Windows 10, dev-folder path exclusions removed

The same machine. The live list, read as admin, still held the broad dev-folder path exclusions, 43 of them. They were removed; the node, git, bash and conhost process exclusions stayed.

| When | `MsMpEng`, % of one core | Machine busy |
|---|---|---|
| Before (3 samples of 5 s) | 6.5–13.4, mean 9.8 | about 85% |
| First minute after (6 samples of 10 s) | 13.6–145.4 | 86–91% |
| 5–8 minutes after (18 samples of 10 s) | 6.9–30.6, mean 19.3 | mean 73% |

Ordinary work, not a controlled load, and launches weren't counted, so this gives no per-launch figure.

### 2026-12-16: managed Windows 11

24 cores, managed, Defender for Endpoint, Dev Drive in performance mode. Session count and Defender version not recorded.

- Two samples, machine 43–55% busy: `MsSense` 0.86–0.92 core, `MsMpEng` 0.52–0.61 core.
- Cloud lookups (event 2010) over about 36 h: all for Defender's own signature data.
- Ignored policy writes (event 5013): about 42 in 36 h, toggling one protection setting every 3–4 hours.
- Network protection blocked an agent's cloud-storage connector.
