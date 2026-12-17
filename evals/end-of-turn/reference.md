**Waiting on you:**
1. Keep the plugin's lint message or write a custom one? Pick: keep. A custom one needs its own rule id, so one consumer would report every site twice (asked 12-08).
2. Merge shared-config PR #25 when CI is green? It adds `vitest/require-to-throw-message`; verify and review are clean (asked 12-08).

**Done:** filed [CARD-1 Adopt the Vitest lint plugin and name the expected error in every toThrow()](https://tracker.example/CARD-1) and [CARD-2 Name the expected error in every toThrow() in the worker package](https://tracker.example/CARD-2), both Backlog and plan-ready. CARD-1 is linked as blocked by CARD-3, which edits the same test files. The proposal is a [comment on swf #40](https://tracker.example/swf/40#comment).

**Where we stand**
- **State:** Waiting on you: the lint message, then the merge yes.
- **Left open:** Nothing else.

Keep the plugin's lint message? A custom one would make one consumer report every site twice.
