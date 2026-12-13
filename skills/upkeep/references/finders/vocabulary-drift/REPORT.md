# The report

Keep it under 150 lines and save it in the catalog folder as `report.md`. Take every number from tool
output, never from memory or a worker's summary: coverage from the `verify --check coverage` summary;
sites and terms from the real `terms` summary; mapping from `verify --check map`; candidates, verdicts,
strength and seeds from `tally`; canaries from `verify --check evidence`; the since-last-run line from
`reuse`. The Spend line is the `line` `upkeep-spend.mjs` prints (SKILL.md R10; it starts `Spend:`), then
the cap the owner approved (R8); `tally`'s `spend` and any other model-spend figure or unit stay off it.

## Header

```
Vocabulary audit: <repo or package>  commit <hash>  <date>
Catalog: <folder in the repo>   Work folder: <path outside the repo>
Since last run: <reuse> reused, <rejudge> rejudged, <added> added, <removed> removed | first run
Coverage: <groups> surface/extension groups, <failed> failed (each with its `misses` of `allowed`), <problems> problems   PASS | FAIL
Sites: <sites> (<by surface>)   Terms: <terms>   Tokens: <kept> kept, <stopped> stopped, <short> short
Contexts: <list or "top-level folders">   Seeds: <files> files, <read> of <lines> lines | none
Concepts: <concepts>   Mapped: <mapped> of <required> required terms   PASS | FAIL
Candidates: <judged> judged of <total> (rest cut by rank)
Verdicts: <SYNONYM> synonym, <DISTINCT> distinct, <HOMONYM> homonym, <GENERIC> generic; <structural> structural
Calibration: <classes calibrated> | not independent
<upkeep-spend line>  Cap: <cap> weighted tokens
Canaries: <passed> of 3 behaved as planted   PASS | FAIL
Drifting concepts: <n> (last run: <n> | first run)
```

Above the header, write SKILL.md R9's `Check:` and `Method:` lines: each FAIL line goes under the list this entry's Check names it in.

## Decision list

One numbered item per concept that needs a choice, in candidate rank order. Each gives a default:

```
1. Shipment. Names: shipment (schema, 41 types, 210 sites), delivery (UI and tracking, 96 sites),
   parcelShipment (12 sites). SYNONYM, structural (api/types.ts:14:3, web/tracking/Delivery.tsx:8:7).
   Default: code name `shipment`; rename delivery (88 code sites, 140 references by search) and
   parcelShipment. UI label: "Delivery" today. Default: keep "Delivery" for users.
2. delivery (HOMONYM). Means the time slot in apps/scheduling/ (31 sites), the shipment elsewhere (96
   sites). Default: rename the scheduling sense to `slot` (31 sites); the other sense follows decision 1.
3. order vs shipment. DISTINCT, parent-of (api/db/schema.sql:22:5: shipments.order_id). Keep both.
   No action; glossary line only.
```

A decision whose default renames anything names the persisted and public sites it leaves as aliases.
A `usage` SYNONYM says "unconfirmed: confirm before renaming" and has no rename default.

## Glossary

One line per concept, sorted by name, ready to paste into the repo's agent context file and docs:

```
shipment  One dispatch of goods to one address, owned by one order. Not: delivery (retired), parcelShipment.
order     A customer's purchase; produces one or more shipments. Not: requisition. Sort order is unrelated.
```

Mark it valid only once the decision list is settled.

## Prevention

Each decision the owner settles ends as a guard rule, a lint entry in the repo's own config, or a
written reason for none: the rule step in the upkeep skill's [R12](../../../SKILL.md#run-protocol-every-entry).
For each retired name, name the lint entry that flags new identifiers containing it, with the canonical
name in the message; scope a homonym's entry to the paths of the retired sense.

Also drafted, for the user to apply:
- **The cause**, if a context file or contributing guide uses a retired name or tells contributors to
  name things per feature: quote the line and draft the replacement.

## Appendix (catalog folder, not the report)

- Every claim with its cites and sense counts (`claims.jsonl`).
- Resolved since last run: concepts `reuse` reported removed.
- Claims dropped after failing `verify --check evidence` twice, with their problems.
- The concept list and mapping (`concepts.jsonl`, `mapping.jsonl`).
