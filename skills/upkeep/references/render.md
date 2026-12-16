# Rendering an instance

theme-parity and type-rhythm render the app's screens. This file says where their instance comes from, how two runs share one, and what the run must leave as it found it. find-component-reinvention's visual half builds a harness instead ([RENDER.md](finders/find-component-reinvention/RENDER.md)) but exports with the same tool. Every command is `node ~/.claude/swf/bin/upkeep-render.mjs`; each prints one JSON line per event and exits 2 with `{"t":"error","reason":...}` on bad arguments.

## Before the first render

Record the tree: `snapshot --root <repo> --out <work folder>/before.json`, before the build and before any server starts. It keeps HEAD and every changed or untracked file with its content hash.

## The run's own instance, when the app allows it

1. **Export.** `export --root <repo> --commit <the recorded commit> --to <work folder>/export --modules`. It writes the commit's files into the work folder, never a linked checkout, and links each package folder's installed packages from the repo (`links` lists them). It installs nothing. If the commit was recorded `+dirty` (R6), the export holds the commit, not the live edits: say so in the header.
2. **Build.** Run the app package's production build script in the export, through the load wrapper (R4) with `--no-record`, with no secrets in its environment. If it needs a variable whose name contains `KEY`, `TOKEN`, `SECRET` or `PASSWORD`, or it fails, use the user-named instance.
3. **Serve.** Start `serve --dir <the build's output folder> --spa` in the background. It binds a port the OS picks on 127.0.0.1 and prints `{"t":"serving","url":...,"pid":...}`; render from that URL. No port is configured, so two runs never clash.
4. **Pilot.** If the pilot's screens (theme-parity's timing renders, type-rhythm's pilot) show a sign-in page, an error page or an empty shell because the app needs a backend, a sign-in or real records, stop the server and use the user-named instance. An app with a sign-in always does: the run never signs in.

## The user-named instance

The user names a local or test instance, never production, as the entry's Prerequisites say, and starts it. Before the first render on it, start `lock --host <host> --port <port>` in the background. It prints `{"t":"locked",...}` once this run holds the instance, and `{"t":"waiting","holder":<pid>}` while another render run does: wait for `locked`, never render beside it. A holder whose process has ended, or that is past its `--ttl` (240 minutes by default), is taken over. The lock lives in the hooks' state folder, so it holds across repos and sessions on this machine.

The report header's instance field says which one rendered: `own build of <commit>` or `<host:port> named by the user`, with the reason for using the user's.

## After the last render

1. Stop the `serve` and `lock` processes by the pid each printed, and check the port is free.
2. `unchanged --root <repo> --from <work folder>/before.json`. Exit 1 fails the run (`check: fail`): name each path in `changed`, and say whether HEAD moved. A write into the repo is harm, never a method shortfall. Never reset or clean the user's tree. Files git ignores are not compared: the user's own server writes its caches there.
3. `remove --dir <work folder>/export`. It removes only a folder `export` made, and unlinks the package links without following them into the repo.
