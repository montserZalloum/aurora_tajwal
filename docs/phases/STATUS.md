# Status — updated by every session, after every landed task

## Phases

| # | Phase | Status | Started | Gate run | Last commit | Notes |
|---|---|---|---|---|---|---|
| 0 | Foundation | not started | | | | DD-1 to confirm at kickoff (DECISIONS.md PD-1) |
| 1 | Org, identity, access | not started | | | | |
| 2 | Rostering | not started | | | | س6 open — ships `split_at_handover` |
| 3 | Attendance | not started | | | | needs BioTime credentials for the live pull only; the importer works on the export files in `docs/files-sent-from-them` |
| 4 | Classification | not started | | | | |
| 5 | Payroll | not started | | | | needs the corpus fixtures (venv + openpyxl, see phase-5/gate.md) |
| 6 | Workflow & portals | not started | | | | may run in parallel with 5 |
| 7 | Billing | not started | | | | area not yet client-reviewed |
| 8 | Reporting & migration | not started | | | | waits for customer report templates |

Status values: `not started` · `in progress (last green: P<n>-T<nn>)` · `partial (gate red: <what>)` · `done`.

## Task log

Append one line per landed task: `YYYY-MM-DD HH:MM · P<n>-T<nn> · <implementer: kimi-k3 | sonnet-5 | opus-5 (orchestrator did it directly)> · <commit> · <one-line note>`

(none yet)

## Kimi quota log

Append one entry per fallback (ORCHESTRATION.md §3.2 step 4): `YYYY-MM-DD HH:MM · P<n>-T<nn> · matched text: "<…>" · tree: <clean | kept partial | stashed as …> · fallback: sonnet-5 · sticky for session: yes/no`

(none yet)

## Open blockers

Questions only the owner can answer, with the exact question and what is blocked. Everything else continues.

(none yet)

## Handoff notes

One paragraph per finished phase: what the next phase inherits, deviations from `spec.md` and why, parameters left `unconfirmed`.

(none yet)
