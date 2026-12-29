---
name: swf-nightly-token-efficiency
description: Nightly: measure the day's token use across Claude Code sessions, find waste, propose fixes. Nightly maintenance already covers this; register it only to run the review on its own.
---

Run the software factory's token efficiency review on its own. Load the `swf:maintenance` skill with the Skill tool, read its reference `references/token-efficiency.md`, and do what it says for the last 24 hours. Today's date is your local date, fixed at the start of the run. This run is unattended: make no changes outside the efficiency folder, and end as the reference's **Unattended run** says.