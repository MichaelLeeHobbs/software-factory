# Searching and reading cheaply

Read before a wide search or reading a large file or log.

Output stays in context and is paid for again on every later call, so take the part you need:

- **A section, not the file.** Find the line with Grep, then Read it with `offset` and `limit`. Read a large file whole only to review or rework all of it. A shell `cat` or `git diff` costs the same; send test and build output to a file and grep that.
- **Narrow first.** Grep for `files_with_matches` or `count`, then `content` on the files that matter, with a `head_limit` and a few lines of context. Example of a failure: a `content` Grep with 20 lines of context across a package, where a count would have named the two files to open.
- **Sweeps go to an Explore agent** when you can start one: many files or naming variants, where only the conclusion matters.
- **One record, not the list.** `get_session` over `list_sessions`; a filter or a small limit on any listing.
