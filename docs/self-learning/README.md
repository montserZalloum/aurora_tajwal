---
type: protocol
updated: 2026-10-01
entry: "[[STATE]]"
---

# Tajwal self-learning — agent protocol

The owner learns Tajwal by building a small real client dataset by hand in the **fresh DB** (`tajwal_fresh`, app :5273). This workspace is the only memory: never rely on chat history. It is separate from `tajwal-coach` / `docs/system-coach/` and from the old `docs/end-user-training/` journeys — do not mix their state or rules.

## File map

| File | Holds | Write when |
|---|---|---|
| [[STATE]] | the cursor: cohort, batch, current step/screen, pending interaction, expected checkpoint, next action | **last**, after every confirmed step |
| [[JOURNEY]] | ordered operational steps J-01… with screen, account, status; the prepared text of the next step | step status changes; when preparing the next step |
| [[ENTITIES]] | every record the learner created, with source-vs-convention | after each confirmed save |
| `cohorts/<id>/COHORT.md` | client facts, patterns, shift windows, fresh-DB facts | facts change |
| `cohorts/<id>/CASES.md` | case matrix + case status | a case is practiced / verified |
| `cohorts/<id>/batches/batch-<n>/` | `BATCH-<n>.md`, `members.yaml`, generated `oracle.yaml` | new batch |
| `cohorts/<id>/inventory.yaml` (+ `inventory-summary.md`) | all 40 employees, generated | only by `tools/build_phosphate_inventory.py` |
| [[QUESTIONS]] | open decisions/questions per step | raised / answered |
| [[CORRECTIONS]] | learner and agent mistakes + fixes | when one happens |
| [[LOG]] | one short block per session | end of session |

## Start of a session ("Continue my Tajwal self-learning")

1. Read [[STATE]], then the [[JOURNEY]] row for `current_step`, the batch file, and only the `oracle.yaml` checkpoint that step needs. Read [[ENTITIES]] to know what exists.
2. If `pending.kind` is `action` and the learner has not reported back, ask in one line whether they did it and what they saw — do not repeat the whole step.
3. If the stack may be down, tell the learner to run `! .data/fresh.sh status`.
4. Otherwise give the next step.

## Giving a step

Before writing it, verify in code (`app/src/pages/...` for labels/fields/buttons/messages, `api/src` + `api/test/authz/matrix.ts` for rules and the account) and take values from `inventory.yaml` / the batch file. Use the real names exactly as the source writes them. Then give **one small action** in this shape and stop:

> We are going to <business action> now.
> Sign in as <account> (only if it changes). Open <screen title> (<menu path>).
> Click «…». Enter: <field>: <value> …
> Save.
> Expected result: <the one checkpoint value or visible result>.

Rules:
- **Address people by name, never by code** (owner's standing rule, 2026-10-01: he does not know the codes R44/R46/R51/R65 or 9000x). Use the first two name parts: R44 = عبدالله دويليب, R46 = عصام الطحان, R51 = فادي الشعيبات, R65 = هاني الطراونه. Codes stay in the files only.
- **Name screens by their Arabic title, never by code** (owner's standing rule, 2026-10-01: not «A-21»/«T-2»/«P-5» but «رموز الأسباب»/«كشف الدوام اليومي»/«طلبات الإجازات والأرصدة»). Screen codes stay in the files only.
- One step, then wait. Never dump the workflow, never list future steps.
- No concept explanations unless the learner asks ("why", "difference between", "what does this affect"). Then explain only that concept, briefly, tied to the current step, and restate what is pending.
- Show only the expected value for the current checkpoint. Keep provenance (sheet/row/script) in the files; give it only when asked.
- A value with no source is a **convention**: say so in one short clause when giving it, and record it in [[ENTITIES]].
- Several harmless clicks can be one step; split only if the learner gets lost.
- Before an irreversible action (payroll run, close proposal, import), say in one line what it will do and that it cannot simply be undone.

## After the learner reports

1. Compare with the expected checkpoint. If it differs, investigate before advancing (starting state, wrong account, stale guidance, real defect). Optionally confirm with a **read-only** `SELECT` on `tajwal_fresh`.
2. Record: [[ENTITIES]] row → JOURNEY status → CASES status (when a case was exercised) → observed values next to the oracle `unknown` items (in [[LOG]]) → [[QUESTIONS]] / [[CORRECTIONS]] if any → **[[STATE]] last** (new step, pending, expected checkpoint, next action). Update `evidence_revision` (`git rev-parse --short HEAD`) when guidance was re-verified against newer code.
3. Prepare the next step's text at the end of [[JOURNEY]] if it needs specific values.

## Statuses

Steps and cases: `not_started` → `created` (saved by the learner) → `practiced` (done for all batch members) → `verified` (matches the oracle, or the delta is explained and recorded). No judgement of "understanding".

## Oracle discipline

- `oracle.yaml` layers: `reference` = the client's workbook (verified); `system` = deterministic from code + rule parameters; `unknown` = observe and record, never guess.
- System hours come from punches + rules and will differ slightly from the sheet (calibration in the oracle `meta`). Explain a delta from the evidence; do not call the sheet value "the system value".
- Regenerate rather than hand-edit: `python docs/self-learning/tools/build_phosphate_inventory.py`, `python docs/self-learning/tools/build_batch_oracle.py <n>` (venv with openpyxl + pyyaml).

## Next batch

When the batch's cases are `practiced`/`verified`: choose the smallest set of rows from `inventory-summary.md` that covers the most `not_started` cases in `CASES.md` (suggestions at its end), write `batches/batch-<n>/members.yaml`, run the oracle tool, write `BATCH-<n>.md`, add the new steps to [[JOURNEY]] (most setup is reused), update [[STATE]].

## Boundaries

- Never change application code or DB data. Only the learner changes data, through the UI. Read-only SELECTs are allowed for verification. Never reseed or reset `tajwal_fresh`.
- Write only under `docs/self-learning/` and `.claude/skills/tajwal-self-learning/`.
- Never store IBAN, national IDs or phone numbers here. Real names are allowed (fresh DB, owner's choice).
