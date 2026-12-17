# Performance reference

What has been measured about machines that run slow under many agent sessions, one file per problem. Nothing loads these files; open the one whose symptom matches what you see.

## Topics

| Symptom | File |
|---|---|
| High CPU with no busy dev process to blame, worse while tests or many sessions start processes (Windows) | [windows-defender.md](windows-defender.md) |

## Adding to it

A new problem gets its own `<topic>.md` and a row above. Every topic file has these `##` sections, in this order:

1. **Symptom**: what someone sees before they know the cause.
2. **How to measure**: the commands, and which need admin.
3. **Root cause**: as far as measured; mark what is inferred.
4. **Levers**: for each, its effect, its security trade-off, and whether it is verified (on which machine) or not tested.
5. **What didn't help**: so nobody tries it again.
6. **Open questions**: what nobody has measured yet.
7. **Evidence**: one dated entry per machine. Add an entry for a new machine or a new measurement; don't rewrite an old one.

Describe a machine by its traits only: OS, cores, managed or not, the version of the software at fault, about how many sessions. Leave out hostnames, people, employers and what a company's policies contain.
