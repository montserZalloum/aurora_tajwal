# Client coverage testing

Goal: prove, workbook by workbook, whether Tajwal can reproduce each client's real payroll month —
and keep one place that says what is covered, which client-months are left, and which gaps are open.

## Layout

```
qa/coverage/
  README.md            this file — how the folder works
  COVERAGE.md          the index: one row per client-month, status and verdict counts. START HERE.
  GAPS.md              every gap/defect/missing feature/owner ruling ONCE (G-01…), with the client-months it affects
  CASE-CATALOGUE.md    every business situation seen in any workbook (K-001…), with the client-months that show it
  PROMPT.md            the brief to give a new session for one client-month
  tools/               shared scripts (workbook readers, synthetic punch generator, compare)
  <YYYY-MM>/<client>/
    source.md          the workbook, its sheets, employee count, REAL or SYNTHETIC punches, alias map rule
    reference/         numbers extracted from the workbook + the self-check against its own formulas
    punches/           the punch file used (the client's, or a generated SYNTHETIC one)
    runs/<YYYY-MM-DD>-run-NN/
                       REPORT.md, findings.md, coverage-matrix.csv, needs-register.md, calc/, compare/,
                       scripts/, data/, screenshots/, journey-log.md, scope-and-environment.md
```

## Rules

- **One gap, one ID.** A run checks `GAPS.md` first. A gap already listed is cited by its G-id and the
  run's client-month is added to its "Affects" column. Only a new behaviour gets a new G-id.
- **One situation, one ID.** Same for `CASE-CATALOGUE.md`: a client-month maps its workbook rows to
  existing K-ids and adds a K-id only for a situation nobody has seen before. The number of new K-ids
  per client is the signal that coverage is converging.
- **REAL vs SYNTHETIC punches.** Only Phosphate July 2026 has a real device export
  (`docs/files-sent-from-them/Transaction_July_2026.xlsx`). Every other client-month uses punches
  generated from its daily hours (`الدوام`, or AMCO's Regular/OT/OT Holiday rows); the client will not
  send more exports (owner, 11 Oct 2026). Synthetic runs say so in `source.md`, in the punch file name,
  and on every finding that depends on chosen clock times. Device-behaviour cases (missed/double
  punches, In/Out errors, rounding between quarter-hours, unknown badges) are NOT_EXERCISED there.
- **Expected values come from the workbook and the written rules**, never from the system's code or output.
- **Everything is entered through the UI** with `@tajwal/e2e/actions` (`tools/e2e/ACTIONS.md`); a missing
  reusable action goes into the library, not a one-off script.
- Real names and salaries may be committed (owner, 11 Oct 2026). Playwright traces (`*.zip`) and login
  sessions (`auth/`) stay local (`.gitignore`); screenshots are committed.
- After a run: update `COVERAGE.md` (row), `GAPS.md` (new/affected gaps), `CASE-CATALOGUE.md` (new
  situations, client-month columns) in the same commit as the run folder.

## History

The Phosphate July 2026 runs lived in `qa/phosphate-coverage-runs/` until 11 Oct 2026 and were moved to
`2026-07/phosphate/runs/`. The original Phosphate brief is
`docs/self-learning/tools/PHOSPHATE-COVERAGE-AGENT-PROMPT.md`; `PROMPT.md` here generalises it.
