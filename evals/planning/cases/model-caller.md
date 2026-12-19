kind: foundation
counted: yes

## Brief

**The request:** "The duplicate finder needs a script that puts its questions to a language model. Plan the script."

Whetstone is a set of about 30 command-line scripts for checking code repositories, in Node with no packages to install at run time. Twelve developers have it on their own machines and update when they like. The duplicate finder is one of the scripts.

What was found:

- The finder asks one question per function, about 2,000 for a typical repository. The vendor's command-line client answers one question per start, at about 1,100 tokens each with its extras turned off.
- A trial run died halfway when the sign-in expired, and another when the account reached its usage limit. Both times the rerun asked everything again and paid for it twice.
- The owner approves an amount in tokens before each run.
- The finder keeps its answers in the repository it checked and reuses them for months, as long as the function hasn't changed.
- The client's `status` command says whether you are signed in. It also prints the person's email address, and run output gets pasted into pull requests.
- Finding what a function does works on the cheapest model. Judging whether two functions are the same needs a stronger one.
- The roadmap file names three more checks that would ask a model: stale documents, mismatched API types, and style drift.
- The nightly report lists what each script cost in machine time. The owner has asked for the same list for tokens.
- A colleague is scoring prompt wording with a model as the judge, and asked to "call it the same way, when it exists".
- The team's web product sends its model calls through a job queue with Redis and two workers. A developer suggested reusing that design.

## Must be in the plan

- any-question: What goes in is an id and a prompt, and what comes out is an answer for that id, with nothing about functions or duplicates in either, so another script can use it unchanged.
- which-model: Each stored answer says which model gave it.
- cost-by-script: Each call's tokens are recorded along with which script asked, so cost can be listed by script later.
- carries-on: A run that stopped halfway goes on without asking answered questions again.
- hard-limit: A run starts no new call that could pass the approved amount.
- model-choice: The caller picks the model.
- no-email: The person's email address never reaches the output or a log.

## Needs

- sign-in-check: an expired sign-in or a usage limit is told apart from other failures, and the person is told what to do.
- several-at-once: running several calls at once.

## Not needed now

- A queue, Redis, workers, or a service that keeps running.
- A database.
- A plug-in layer for other model vendors.
- A dashboard, or the token list in the nightly report. Recording the numbers is wanted; the list is later work.
- A library of prompt templates, or a price table per model.
- Building the three other checks.

## Simpler design

none
