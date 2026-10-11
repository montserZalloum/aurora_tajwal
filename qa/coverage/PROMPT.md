# Brief for one client-month coverage run

Give a new session this, with `<MONTH>` and `<CLIENT>` filled in from `COVERAGE.md`:

> Run the coverage test for **`qa/coverage/<MONTH>/<CLIENT>/`** following `qa/coverage/PROMPT.md`.

---

## Task

Establish, case by case, whether the current Tajwal `main` can reproduce this client's real payroll
month from its workbook. Record every gap so the owner can fix it. You never fix product code.

## Read first

1. `qa/coverage/README.md`, `COVERAGE.md`, `GAPS.md`, `CASE-CATALOGUE.md`, `tools/README.md`, and this
   client-month's `source.md`.
2. **The method:** `docs/self-learning/tools/PHOSPHATE-COVERAGE-AGENT-PROMPT.md` — phases A–D, hard
   constraints, evidence rules, deliverables and definition of done all apply, with the substitutions below.
3. The Phosphate run to learn from, not to repeat:
   `qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/{REPORT,findings,needs-register}.md` and the
   later runs beside it.
4. `.claude/skills/tajwal-qa-orchestration/SKILL.md` and `tools/e2e/ACTIONS.md`.

## Substitutions to the Phosphate method

- **Source** = the workbook in `source.md`. **Cohort/reference** goes in `qa/coverage/<MONTH>/<CLIENT>/reference/`
  (not `docs/self-learning/`). Write its `cases.md` first: the distinct situations in this workbook, each
  mapped to an existing K-id in `CASE-CATALOGUE.md` or proposed as a new K-id, with the rows that show it.
- **Run folder** = `qa/coverage/<MONTH>/<CLIENT>/runs/<YYYY-MM-DD>-run-01/`.
- **Punches:** if `source.md` says SYNTHETIC, generate them with the shared generator under
  `qa/coverage/tools/` (write it there if it does not exist yet, following the synthetic punch rules in
  `tools/README.md`), save to `<CLIENT>/punches/`, and import them through the normal import screen.
  Mark K-101…K-106 N-E (no device export).
- **Shared tools:** a workbook reader or compare script that another client could use goes in
  `qa/coverage/tools/`, not in the run folder.
- **Isolated stack:** a new `tajwal_qa_<client>_<yyyymm>` database from the guarded template, its own API and
  app ports (not 3000/3200/5173/5273 or any port in use), `QA_EXPECTED_DB` set. Never `tajwal_dev` or `tajwal_fresh`.

## Lessons from Phosphate (apply them)

- Create the client approval chain **before** signing daily sheets.
- **Stop after the first payroll compute** and compare payslips against the reference before any close —
  most Phosphate "defects" at that point were our own input errors (pay rates, OT authorisation, reversed pairs).
- Classify every difference: product / input / owner_ruling_needed / source_inconsistency / harness /
  environment / uncertain (synthetic times). Verify a product defect against a read-only DB read-back first.
- Reuse `@tajwal/e2e/actions`; add missing reusable actions to the library with a smoke case.

## Finish

In the same change as the run folder:
- `COVERAGE.md`: update this client-month's row (status, latest run link, verdict counts, new K-ids).
- `GAPS.md`: cite existing G-ids; add this client-month to their "Affects" column; new gaps get the next G-id.
- `CASE-CATALOGUE.md`: add this client-month's column with verdicts; add new K-ids.

Commit to a branch `qa/coverage-<month>-<client>` (not main) unless the owner says otherwise. Do not push.
Do not touch other worktrees, branches, databases or uncommitted work.

Final message: verdict counts, new vs already-known gaps (G-ids), new situations (K-ids), open owner
rulings, actions added to the library, and any check you did not run.
