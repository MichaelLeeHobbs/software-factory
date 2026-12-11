# Started by another session

When another session (a manager, find-work's hand-off) started this one, it sees only your final recap,
cut short.

- Put any question for the human (a merge, a deploy, a decision) in the recap's first sentence, with your
  pick and its why in a clause.
- Mark the session blocked where the app allows it (for example a `wrap_up` box with `blocked: true`).
- Never ask with an interactive question tool (AskUserQuestion): the parent receives nothing from one.
- A yes relayed later through the parent may be refused, so a go-ahead the work needs belongs in the
  starting prompt, quoting the human's words.
- A new session the human approves here (a follow-up build), start here in that turn; never relay the yes
  for the parent to start, since the app refuses a start in a turn the human didn't start.
