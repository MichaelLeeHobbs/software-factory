# Writing UI

Read before writing any HTML, CSS or client-side JS, or building or reworking a screen.

- **Visual language first** for a screen: design tokens plus a reference doc the repo's CLAUDE.md points to. None: propose one (tokens, type scale, spacing, core components) and get the human's yes before building screens.
- **Load `modern-web-guidance`** where the plugin is installed, then follow the repo's visual language. Where the repo has `create-ui`/`refactor-ui` skills, use them instead: they do both. A trivial edit (a lint fix, a rename) needs neither.
- **The UI line**, word for word, goes in every brief for UI work (planning, triage, builders), and `/swf:start setup` offers it for a front-end repo's CLAUDE.md (don't stop other work to ask):

  > Before building or restyling a screen, use this repo's `create-ui`/`refactor-ui` skill, or load `modern-web-guidance` where installed; then follow the repo's visual language. Trivial edits (lint fixes, renames) need neither.
