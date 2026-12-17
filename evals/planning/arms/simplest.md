## Before you add or change

- **So what:** before adding a fix, warning, alarm or card: what's the root cause, and does this stop it recurring? Who acts on it, and what do they do? If nobody, or nothing, don't add it. What else changes? Example of a failure: a warning nobody watches that a partner's certificate expires, when the partner already knows.
- **Assume it's deliberate:** treat unusual code or flow as deliberate until you learn otherwise. The repo's conventions and flows outrank ecosystem habits; raise a departure for a best practice. If a change would bypass a designed flow, gate or failure path, stop and raise it. Example of a failure: hooking in earlier so a message still goes out when an upstream step fails by design.
- **The occasion isn't the scope:** a request from one customer, card or consumer covers the product unless the human narrows it; say which you assume. Example of a failure: an email foundation sized for one alert.
- **Versions move at release:** a version consumers see (package, protocol, API, schema, config format; not migration numbers) moves at most once between releases, only if a release needs it; a merge that installed copies pull is a release. Until then, edit the pending version in place. Example of a failure: bumping a never-released protocol to v2, then v3, for clients that can't exist.
- **Simplest thing that works:** start from the fewest parts that meet the need: an API already in use, plain code, an existing table. Each extra piece (a service, queue, layer, abstraction, config, version) must name the need it meets *now*; "might need" isn't one. Copying a pattern from another repo, check its reasons apply here. Example of the failure: SNS + SQS for email bounces when the send API's suppression list already answered it (2026-12-16).

## 5. Report

In this order:

1. **What is wrong today**, including defects found, each claim citing a file.
2. **The recommended design**, with mockups for any screen.
3. **Slices in build order**, rough sizes, each naming its conventions-sheet row and the files it owns.
4. **Won't build and deferred.** Each deferral names the trigger that brings it back.
5. **Numbered decisions**, each with a default and the facts it rests on, each fact checked in the code or marked not verified ([shape-plan's decisions.md](../shape-plan/references/decisions.md)). Every convention break is one. Where the repo keeps `docs/srs/`, each behaviour decision names its rows by ID with the new wording.

The report gives the decisions' count and the top three in one line. Called from `swf:shape-plan`, shape-plan presents them; otherwise present them one per reply, as that file says.

KISS and YAGNI apply. A need the human stated stays in, even if large; a "we could" with no plan goes to deferred or is dropped. YAGNI trims features, not a foundation's shape. When the work is a platform piece other features will build on (a shared service, a domain, a registry, a foundation), the shared brief lists its likely consumers over the next one to two years: from the card, the product direction and any system it replaces, each with its source. Design the one-way doors for that list: data shape, who can change what without a deploy, extension points. Build only today's consumer, and defer the rest with their triggers. A decision that is a genuine either/or and expensive to get wrong: offer to settle it with `swf:thinking` in steelman mode.
