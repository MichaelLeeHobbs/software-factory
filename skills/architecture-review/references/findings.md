# Finding and re-checking violations

Readers and re-checkers are `general-purpose` agents on the `review` job's pick, never Explore or Plan. Each gets its own folder, `<work>/<agent name>/`, and writes its rows there. None of them edits the repo.

## Reader brief

At most six in all, one package or layer each. Give each:

1. The repo path, the commit, and the files that are its own. It reads those whole, and others only to follow a call.
2. The agreed rules, word for word, with their names. Not the `open` ones.
3. Its package's part of the import map: what it imports and what imports it.
4. What to look for, beyond the rules about imports that the tool already covers. Keep the lines that fit its package:
   - a controller, route or job handler that decides something about the business, or builds a query;
   - a service that reaches the database, the ORM or an external API when a repository or client owns that;
   - domain code that knows about HTTP, the database, the framework or the environment;
   - a module that reads or writes another module's tables, or depends on the order another module runs in;
   - in a library or UI package too: a decision another module owns, made a second time; an input checked in one place and trusted as checked in another;
   - roles: what each `*Service`, `*Manager`, `*Repository`, `*Handler` really does. Two names for one role, or one name for two.
5. The practices in [practices.md](practices.md) that fit its package, to answer as its Answering section says.
6. What to return: the rows below, its practice answers, the strengths and structural risks it saw, each with a `path:line`, and the files it did not read.

Tell it: report only a break of a rule on the list, or of a practice it was given. A practice break goes in its practice answers, not as a row, unless an agreed rule says the same: then it is a row under that rule's name. Something that looks wrong but breaks none is a risk, or a rule to suggest. Finding nothing is a good result.

## A row

| Field | Holds |
| --- | --- |
| `rule` | The agreed rule's name |
| `where` | `path:line`, every place |
| `what` | What the code does there, in one sentence, quoting the line |
| `why` | What it costs here: what can't be changed, tested or reused, or what already went wrong |
| `fix` | The smallest change that ends the break, naming the file it moves to |
| `size` | `small` (one sitting, no behaviour change) or `card` |

## Re-check brief

A fresh agent that read nothing before, for every candidate, the tool's too. Group them by rule or package, about 15 to an agent. It gets the repo path, the commit, the rules with where each is stated, and each candidate's rule and places. Leave out the reader's `why` and `fix`, so it judges for itself.

It reads the passage that states the rule, then searches the decision records, specs and accepted requirements for an exception. It opens each place, follows the import to what is used, and answers, one verdict per place when they differ:

- **`break`**: the code does what the rule forbids. With its own `fix`.
- **`misplaced`**: the import exists only because something sits in the wrong file, such as a constant or a type in the schema file. One finding, whose fix is moving that thing.
- **`allowed`**: the rule or a documented exception permits it. Cite the line.
- **`wrong`**: the code doesn't do what the candidate says.

With each verdict, its reason:

- A claim about behaviour is run when the code loads without an install; else the reason says it was only read.
- A real problem the rule doesn't forbid is still `allowed` or `wrong`, plus one line saying what it is. The report lists it as a risk.
- When the rule's wording makes the verdict a coin toss, name the words.

## Merge

Keep the `break` and `misplaced` ones, and merge those with one cause into one finding that lists every place. Where the two fixes differ, take the smaller one that ends the break and keeps what each place does for the user: two tests that look like copies can answer different questions ("can this be applied", "can this still be edited"), and merging them breaks one. Record each verdict with its reason in `<work>/recheck.md`: the report gives the count of each.

A rule with more `allowed` or `wrong` than breaks, or a coin toss, is badly worded. Take it back to the human with the examples.
