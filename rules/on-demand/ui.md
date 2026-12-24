# Writing UI

Read before writing any HTML, CSS or client-side JS, or building or reworking a screen.

- **Visual language first** for a screen: design tokens plus a reference doc the repo's CLAUDE.md points to. None: propose one (tokens, type scale, spacing, core components) and get the human's yes before building screens.
- **Load `modern-web-guidance`** where the plugin is installed, then follow the repo's visual language. Where the repo has `create-ui`/`refactor-ui` skills, use them instead: they do both. A trivial edit (a lint fix, a rename) needs neither.
- **The UI line**, word for word, goes in every brief for UI work (planning, triage, builders), and `/swf:start setup` offers it for a front-end repo's CLAUDE.md (don't stop other work to ask):

  > Before building or restyling a screen, use this repo's `create-ui`/`refactor-ui` skill, or load `modern-web-guidance` where installed; then follow the repo's visual language. Trivial edits (lint fixes, renames) need neither.

## Right control for the task

Pick a control by how many options there are, whether the user picks one or several, and how often they do it (more often: fewer clicks), not by how it looks. The counts are rough guides, not limits.

- **On or off:** a checkbox or switch.
- **One of a few** (2-5): radio buttons or a segmented control, all visible.
- **One of more** (6-15): a plain select.
- **One of many** (16+): a select or combobox you can type to search.
- **Several of a short list:** checkboxes, all visible.
- **Several of a long list:** a searchable checkbox list that stays open while picking, with a count, "clear all" and the picks shown together.

A multi-select never closes after one pick, and a long list always has search. Chips show a few things already picked, each with a way to remove it; they aren't how you pick from a long list.

The repo's own component and visual language win when they do the job. When its component doesn't (its multi-select closes on each pick), fix or extend it, or raise it when that's outside your task; never build a second one beside it.

Before calling the screen done, try each control you added or changed the way the task repeats it (a multi-select: pick six, not one).
