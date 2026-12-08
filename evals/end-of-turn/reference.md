**Needs you:** merge shared-config PR #25 when CI is green? It adds `vitest/require-to-throw-message`; verify and review are clean.
**Decide:** keep the plugin's lint message or write a custom one? Pick: keep. A custom one needs its own rule id, so one consumer would report every site twice.
**Done:** filed [CARD-1 Adopt the Vitest lint plugin and name the expected error in every toThrow()](https://tracker.example/CARD-1) and [CARD-2 Name the expected error in every toThrow() in the worker package](https://tracker.example/CARD-2), both Backlog and plan-ready. CARD-1 is linked as blocked by CARD-3, which edits the same test files. The proposal is a [comment on swf #40](https://tracker.example/swf/40#comment).

**Where we stand**
- **State:** Waiting on you: the merge yes and the message call.
- **Left open:** You: PR #25 merge (asked 12-08). You: lint message (asked 12-08).

Keep the plugin's lint message? A custom one would make one consumer report every site twice.
