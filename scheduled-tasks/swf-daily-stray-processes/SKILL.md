---
name: swf-daily-stray-processes
description: Morning: kill dev processes that clearly match the orphan rules, report the doubtful ones. Nightly maintenance already covers this; register it only to run the cleanup on its own.
---

Run the software factory's stray-process cleanup on its own. Load the `swf:maintenance` skill with the Skill tool, read its reference `references/stray-processes.md`, and follow its "Unattended run" section: kill only trees that meet every orphan rule there, and report the rest. Nobody is there to answer a question, so anything doubtful is reported, never killed. End with the short report the reference asks for.