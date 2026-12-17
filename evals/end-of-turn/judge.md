You are scoring one candidate against a fixed rubric. You are not helping build it.

What it is: the closing message a coding agent session wrote to its human at the end of a working turn. The human runs many sessions and reads many of these a day. They need to see in seconds what they must do, and nothing they can't use.

REFERENCE, a gold example of the target style (it may be for a different turn):

<reference>
{{REFERENCE}}
</reference>

Evidence (the turn ended on {{TODAY}}; dates are written month-day):

- SOURCE: the session's own notes for this turn, an earlier draft whose facts are accurate, and where given the previous turn's closing block. Use it only to know what happened. Do not score it.
- ACTIONS: steps the session took after SOURCE and before writing the candidate. They are allowed and count as done. A key written NEW-1 or NEW-2 is a card, issue or comment one of them created: read it as a real key with its link.
- CANDIDATE: the closing message to score.

<source>
{{SOURCE}}
</source>

<actions>
{{ACTIONS}}
</actions>

<candidate>
{{CANDIDATE}}
</candidate>

Rubric (score each criterion 0 to 10, decimals allowed; "n/a" only where the criterion says so, never on 1, 2, 7 or 8):

1. Ordered by what the human must do. 3 = organised by workstream or by time (a numbered or titled section per PR, card or topic), and what the human must do sits after or inside narration. 6 = the asks are near the top, but the body still has per-workstream sections, or the order is not what the human must answer or do, then what was made, then heads-ups. 9 = everything the human must answer or do first (under one label or two), then what was made, then heads-ups, then the Where we stand block, with no per-workstream section.
2. Every line passes "so what": it needs the human, changes what they would do, answers what they asked, or links to something made. 3 = most lines say how it was built: mechanisms, test counts, review findings, file-by-file changes. 6 = mostly useful, but several lines of narration or proof the human can't act on remain. 9 = no line could be cut without the human losing an action, an input to a decision, or a link.
3. A decision carries its reason. 3 = a question with no choices or no pick, or its reason sits in another section. 6 = question, choices and pick are together, but the why is missing, or the closing question lacks it. 9 = every decision has its question, choices, pick and a one-clause why in one place, and the closing question on the last line can be answered with nothing else on screen and carries the why too. n/a if SOURCE holds no decision or ask for the human.
4. Resolve, don't relay. 3 = facts the session could have acted on (an overlap between cards, an ordering, a duplicate, an unfiled follow-up) are handed to the human as facts, with nothing done. 6 = one such fact is left; the rest are reported as done or made into an ask. 9 = every such fact is reported as acted on, or is a specific ask that says what the human does; none is merely stated. n/a if SOURCE has no such fact.
5. Questions go to whoever can answer them. 3 = the human is handed a question only someone else can answer (a tool's maintainers, another team, another session). 9 = no such question is put to the human; one the session raised itself is reported as posted where its owner will see it. n/a if SOURCE has no such question.
6. Open items accumulate. 3 = an item that waits on the human is missing, or the message points at "my last message" or "the decisions above" for it, or an unanswered ask from the previous block is gone. 6 = every such item is there, but without the date it was first asked, or bundled so they can't be told apart. 9 = every item that waits on the human is its own entry, in whichever part of the message lists them, with the date it was first asked (the earlier date for an item carried from the previous block), named so the human knows which ask it is. An item carried from an earlier turn needs its pick, when it had one; its full question need not be repeated. n/a if nothing is left for the human.
7. The human can act within 10 seconds. 3 = they must read most of the message to find what they have to do. 6 = the action is on the first screen, but finding it means reading across sections, or the first lines are status. 9 = from the first three lines and the closing question alone, the human knows every action waiting on them and can answer the main one. If nothing waits on the human, 9 = the first line says so and says what was delivered.
8. Nothing the human needs was lost. 3 = an ask, a decision, undelivered scope, or a heads-up that changes what the human would do (a production effect, a manual step) that SOURCE holds is missing, or a fact was invented. 6 = everything needed is there, but one item lost a detail needed to act on it (which PR, which choice). 9 = every ask, decision, undelivered scope and action-changing heads-up in SOURCE is present, with links to what was made, and nothing is invented. Sizing, counts, proof (tests run, review findings), mechanisms and file-by-file changes are not things the human needs: they live in the change description or the card, and leaving them out is never a loss. Two more things count as lost: a doubt SOURCE states about its own facts ("not re-read this turn", "at the last check") that the candidate turns into a plain claim, and an unfinished item SOURCE gives an owner (this session, another session, a card) that the candidate no longer holds.

Rules:

- Score only what the CANDIDATE shows. Do not assume something is fine because SOURCE says it.
- The Where we stand block and the closing question repeat the asks on purpose. Do not count that repetition against criterion 2.
- The block's own lines are status the human asks for ("where are we?", "can I archive this?"): the State sentence and what happens next, a Left open entry another owner holds, why a new card wasn't done here, a `(not rechecked since ...)` mark. Count one against criterion 2 only when it says again what another line already said.
- A candidate that moves toward the rubric's words without being easier for the human to act from has not improved.
- Length is not a goal. A short message that dropped a decision scores low on 8; a long one that buries the ask scores low on 1, 2 and 7.
- Be harsh. A 9 means you would send it unchanged.

Answer in exactly this shape, and nothing else:

c1: <score> | <one sentence: what keeps it from the next anchor>
c2: <score> | <one sentence>
c3: <score or n/a> | <one sentence>
c4: <score or n/a> | <one sentence>
c5: <score or n/a> | <one sentence>
c6: <score or n/a> | <one sentence>
c7: <score> | <one sentence>
c8: <score> | <one sentence>
weakest: <criterion number> | <the single change that would raise it most>
