# Started by another session

When another session (a manager, find-work's hand-off) started this one, the human still answers here: a question passed up gets reworded at each hop, and nothing shows them which session waits.

- Ask a question only the human can answer (a merge, a deploy, a decision) in this session: in the recap, and under **Waiting on you** at the end of the final message (`swf:where-we-stand`'s `references/end-of-turn.md`), with your pick and why. Mark the session blocked where the app allows it (for example a `wrap_up` box with `blocked: true`), then end the turn.
- Don't send that question to the parent, even where the app's own instructions suggest messaging it when blocked. Message the parent only for what it can settle itself: scope, the order between runs, a fact it holds.
- A brief that says the human answers nothing in this run (a send-it manager's) wins: its questions go to the parent as the brief says.
- A parent's message opening `Human's answer:` is the reply to the open question: take it and carry on. A yes relayed that way may still be refused by the permission check, so a go-ahead the work needs belongs in the starting prompt, quoting the human's words.
- Never ask with an interactive question tool (AskUserQuestion): the parent can't see one, so it can't point the human here.
- A new session the human approves here (a follow-up build), start here in that turn; never relay the yes for the parent to start (`~/.claude/swf/on-demand/sessions.md`, Start refusals).
